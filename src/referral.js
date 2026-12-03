// src by SRT X CHEATS. Copy right SRT X CHEATS
// REFERRAL system
//  - Only RESELLER / PRO RESELLER accounts own a refer code (users/{uid}.refCode, lookup doc refCodes/{CODE}).
//  - A brand-new account that signs up through a refer link gets users/{uid}.referredBy = referrer uid.
//  - Every purchase of a referred PLAIN USER pays REFERRAL_CASHBACK_PERCENT (default 5) % back to the referrer.
//  - The moment the referred account becomes RESELLER or PRO RESELLER it leaves the referrer's list
//    (referredBy is cleared, the old referrer is kept in referredByFormer) and cashback stops.
import crypto from 'node:crypto';
import { db } from './firebase.js';
import { invalidateUserDoc } from './userCache.js';
import { isResellerTier, releaseReferralFields } from './proTier.js';
export { releaseReferralFields };

export const CASHBACK_PERCENT = Number(process.env.REFERRAL_CASHBACK_PERCENT) > 0 ? Number(process.env.REFERRAL_CASHBACK_PERCENT) : 5;
export const MAX_TRANSFER = 100000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O/1/I

export function normalizeRefCode(v) {
  return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}
const randomCode = () => 'SRT' + Array.from(crypto.randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join('');

export const cashbackFor = (price) => Math.floor((Number(price) || 0) * CASHBACK_PERCENT / 100);

// The refer code of a reseller/pro (created on first use). Returns '' for plain users.
export async function ensureRefCode(uid) {
  const userRef = db().collection('users').doc(uid);
  for (let attempt = 0; attempt < 6; attempt++) {
    const code = randomCode();
    const codeRef = db().collection('refCodes').doc(code);
    const out = await db().runTransaction(async (tx) => {
      const [u, c] = await Promise.all([tx.get(userRef), tx.get(codeRef)]);
      if (!u.exists) return { code: '' };
      const d = u.data();
      if (!isResellerTier(d.role)) return { code: '' };
      if (d.refCode) return { code: d.refCode, existing: true };
      if (c.exists) return null;                                   // code taken: try another
      tx.set(codeRef, { uid, createdAt: new Date().toISOString() });
      tx.set(userRef, { refCode: code }, { merge: true });
      return { code, created: true };
    });
    if (out) { if (out.created) invalidateUserDoc(uid, { history: false }); return out.code; }
  }
  throw new Error('Could not create a refer code, try again');
}

export async function findReferrer(code) {
  code = normalizeRefCode(code);
  if (code.length < 6) return null;
  const c = await db().collection('refCodes').doc(code).get();
  if (!c.exists) return null;
  const uid = c.data().uid;
  const u = await db().collection('users').doc(uid).get();
  if (!u.exists) return null;
  const d = u.data();
  if (!isResellerTier(d.role) || d.refCode !== code || d.ban || d.banned) return null;
  return { uid, name: d.profileName || '', data: d };
}

// Called from /api/user/init: link a NEW account to the referrer. Never throws, never blocks sign-up.
export async function attachReferral(newUid, code) {
  try {
    const ref = await findReferrer(code);
    if (!ref || ref.uid === newUid) return { ok: false };
    const userRef = db().collection('users').doc(newUid);
    const done = await db().runTransaction(async (tx) => {
      const s = await tx.get(userRef);
      const d = s.exists ? s.data() : {};
      if (d.referredBy || d.referredByFormer || isResellerTier(d.role)) return false;
      tx.set(userRef, { referredBy: ref.uid, referredByCode: normalizeRefCode(code), referredAt: new Date().toISOString() }, { merge: true });
      return true;
    });
    if (done) invalidateUserDoc(newUid, { history: false });
    return { ok: done, name: ref.name };
  } catch (e) { console.warn('[referral] attach failed:', e?.message || e); return { ok: false }; }
}

// 5% cash back to the referrer after a referred PLAIN USER bought something. Runs AFTER the purchase committed and
// never throws (a cashback problem must never turn a paid purchase into a failure).
export async function payCashback(buyerUid, price, what = 'purchase') {
  try {
    const amount = cashbackFor(price);
    if (amount < 1) return { paid: 0 };
    const buyerSnap = await db().collection('users').doc(buyerUid).get();
    if (!buyerSnap.exists) return { paid: 0 };
    const b = buyerSnap.data();
    const referrerUid = b.referredBy;
    if (!referrerUid || referrerUid === buyerUid || isResellerTier(b.role)) return { paid: 0 };
    const refRef = db().collection('users').doc(referrerUid);
    const now = new Date().toISOString();
    const out = await db().runTransaction(async (tx) => {
      const [bs, rs] = await Promise.all([tx.get(db().collection('users').doc(buyerUid)), tx.get(refRef)]);
      if (!rs.exists || !bs.exists) return { paid: 0 };
      const bd = bs.data(), rd = rs.data();
      if (bd.referredBy !== referrerUid || isResellerTier(bd.role) || !isResellerTier(rd.role)) return { paid: 0 };
      const after = Number(rd.balance || 0) + amount;
      const name = bd.profileName || bd.email || 'referred user';
      tx.set(refRef, {
        balance: after,
        referralEarnings: Number(rd.referralEarnings || 0) + amount,
        adminLog: [...(rd.adminLog || []), { delta: amount, note: `Referral cashback ${CASHBACK_PERCENT}% — ${name} bought ${what} (${price})`, resultingBalance: after, at: now }],
      }, { merge: true });
      tx.set(db().collection('users').doc(buyerUid), { referralCashbackGiven: Number(bd.referralCashbackGiven || 0) + amount }, { merge: true });
      return { paid: amount, referrerUid };
    });
    if (out.paid) { invalidateUserDoc(out.referrerUid, { history: false, balance: true }); invalidateUserDoc(buyerUid, { history: false }); }
    return out;
  } catch (e) { console.warn('[referral] cashback failed:', e?.message || e); return { paid: 0 }; }
}

// Reseller/pro -> one of THEIR referred users. Money moves in one transaction, both sides get an adminLog line.
export async function transferToReferral(fromUid, toUid, amount) {
  amount = Number(amount);
  if (!Number.isInteger(amount) || amount < 1) return { ok: false, status: 400, error: 'Enter a whole amount of at least 1.' };
  if (amount > MAX_TRANSFER) return { ok: false, status: 400, error: 'Amount is too large.' };
  if (!toUid || toUid === fromUid) return { ok: false, status: 400, error: 'Choose one of your referred users.' };
  const fromRef = db().collection('users').doc(fromUid), toRef = db().collection('users').doc(toUid);
  const now = new Date().toISOString();
  const out = await db().runTransaction(async (tx) => {
    const [f, t] = await Promise.all([tx.get(fromRef), tx.get(toRef)]);
    if (!f.exists || !t.exists) return { ok: false, status: 404, error: 'Account not found.' };
    const fd = f.data(), td = t.data();
    if (!isResellerTier(fd.role)) return { ok: false, status: 403, error: 'Only Reseller / Pro Reseller can transfer.' };
    if (fd.ban || fd.banned) return { ok: false, status: 403, error: 'Your account is restricted.' };
    if (td.referredBy !== fromUid) return { ok: false, status: 403, error: 'This user is not in your referral list.' };
    const fb = Number(fd.balance || 0);
    if (fb < amount) return { ok: false, status: 402, error: 'Not enough balance.' };
    const fa = fb - amount, ta = Number(td.balance || 0) + amount;
    tx.set(fromRef, { balance: fa, adminLog: [...(fd.adminLog || []), { delta: -amount, note: `Transfer to referred user ${td.profileName || td.email || toUid}`, resultingBalance: fa, at: now }] }, { merge: true });
    tx.set(toRef, { balance: ta, adminLog: [...(td.adminLog || []), { delta: amount, note: `Transfer from referrer ${fd.profileName || fd.email || fromUid}`, resultingBalance: ta, at: now }] }, { merge: true });
    return { ok: true, fromBalance: fa, toBalance: ta, toName: td.profileName || td.email || '' };
  });
  if (out.ok) { invalidateUserDoc(fromUid, { history: false, balance: true }); invalidateUserDoc(toUid, { history: false, balance: true }); }
  return out;
}
