// src by SRT X CHEATS. Copy right SRT X CHEATS
// REFER & EARN  (every USER, RESELLER and PRO RESELLER has a refer code)
//  - A new account that signs up through a refer link gets users/{uid}.referredBy = referrer uid (it stays, whatever role it gets later).
//  - Every purchase of a referred account costs   its own price + 1 %   (user 20 -> 20.20, reseller 10 -> 10.10, pro 5 -> 5.05).
//    The extra 1 % is paid to the referrer's balance in the same transaction, so it can be used / transferred like any balance.
//  - The referrer can transfer balance (funds + earned 1 %) to the people in the referral list.
import crypto from 'node:crypto';
import { db } from './firebase.js';
import { invalidateUserDoc } from './userCache.js';

export const FEE_PERCENT = Number(process.env.REFERRAL_FEE_PERCENT) >= 0 && process.env.REFERRAL_FEE_PERCENT !== undefined && process.env.REFERRAL_FEE_PERCENT !== '' ? Number(process.env.REFERRAL_FEE_PERCENT) : 1;
export const CASHBACK_PERCENT = FEE_PERCENT;            // old name, still imported by routes/referral.js
export const MAX_TRANSFER = 100000;
export const ELIGIBLE_ROLES = ['user', 'reseller', 'pro_reseller'];   // sub resellers work through their pro, not through refer codes
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O/1/I

const r2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
export const roleCanRefer = (d) => !!d && ELIGIBLE_ROLES.includes(d.role || 'user') && !d.ban && !d.banned;

export function normalizeRefCode(v) {
  return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}
const randomCode = () => 'SRT' + Array.from(crypto.randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join('');

// price a REFERRED buyer pays: own price + FEE_PERCENT (2 decimals). fee = what the referrer earns.
export const withReferralFee = (price, pct = FEE_PERCENT) => {
  const base = r2(price);
  if (!(base > 0) || !(pct > 0)) return { base, total: base, fee: 0 };
  const total = r2(base * (1 + pct / 100));
  return { base, total, fee: r2(total - base) };
};

// The refer code of an account (created on first use). '' for roles without refer codes.
export async function ensureRefCode(uid) {
  const userRef = db().collection('users').doc(uid);
  for (let attempt = 0; attempt < 6; attempt++) {
    const code = randomCode();
    const codeRef = db().collection('refCodes').doc(code);
    const out = await db().runTransaction(async (tx) => {
      const [u, c] = await Promise.all([tx.get(userRef), tx.get(codeRef)]);
      if (!u.exists) return { code: '' };
      const d = u.data();
      if (!roleCanRefer(d)) return { code: '' };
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
  if (!roleCanRefer(d) || d.refCode !== code) return null;
  return { uid, name: d.profileName || '', data: d };
}

// The referrer that has to be paid when THIS buyer buys something, or null (not referred / referrer not valid / buyer is a sub reseller).
export async function referrerOf(buyerData) {
  try {
    if (!buyerData || !buyerData.referredBy || !(FEE_PERCENT > 0)) return null;
    if (!ELIGIBLE_ROLES.includes(buyerData.role || 'user')) return null;
    const r = await db().collection('users').doc(String(buyerData.referredBy)).get();
    if (!r.exists || !roleCanRefer(r.data())) return null;
    return { uid: r.id, data: r.data() };
  } catch (e) { console.warn('[referral] referrerOf failed:', e?.message || e); return null; }
}

// Called from /api/user/init and /api/referral/claim: link a NEW (still unused) account to the referrer. Never throws.
// Returns { ok, reason, name }  reason: invalid_code | self | already_referred | not_new | loop | error
export async function attachReferral(newUid, code) {
  try {
    code = normalizeRefCode(code);
    const ref = await findReferrer(code);
    if (!ref) return { ok: false, reason: 'invalid_code' };
    if (ref.uid === newUid) return { ok: false, reason: 'self' };
    const userRef = db().collection('users').doc(newUid);
    const out = await db().runTransaction(async (tx) => {
      const s = await tx.get(userRef);
      const d = s.exists ? s.data() : {};
      if (d.referredBy || d.referredByFormer) return { ok: d.referredBy === ref.uid, reason: 'already_referred' };
      if (Number(d.totalKeysBought || 0) > 0 || Number(d.totalSpent || 0) > 0) return { ok: false, reason: 'not_new' };   // only brand-new accounts
      const created = Date.parse(d.createdAt || '');
      if (created && Date.now() - created > 3 * 86400_000) return { ok: false, reason: 'not_new' };                          // account older than 3 days
      if (ref.data.referredBy === newUid) return { ok: false, reason: 'loop' };                                              // no A <-> B loops
      tx.set(userRef, { referredBy: ref.uid, referredByCode: code, referredAt: new Date().toISOString() }, { merge: true });
      return { ok: true, reason: '' };
    });
    if (out.ok && !out.reason) invalidateUserDoc(newUid, { history: false });
    return { ...out, name: ref.name };
  } catch (e) { console.warn('[referral] attach failed:', e?.message || e); return { ok: false, reason: 'error' }; }
}

// Used INSIDE the purchase transaction (reads of the referrer must be done before any write): adds the fee to the referrer.
export function creditReferrerInTx(tx, refRef, refData, { fee, buyerName, what, price }) {
  const now = new Date().toISOString();
  const after = r2(Number(refData.balance || 0) + fee);
  tx.set(refRef, {
    balance: after,
    referralEarnings: r2(Number(refData.referralEarnings || 0) + fee),
    adminLog: [...(refData.adminLog || []), { delta: fee, note: `Referral earn ${FEE_PERCENT}% — ${buyerName || 'referred user'} bought ${what} (${price})`, resultingBalance: after, at: now }],
  }, { merge: true });
  return after;
}

// Any account -> one of ITS referred users (funds and earned 1 % are the same balance). One transaction, both sides get a log line.
export async function transferToReferral(fromUid, toUid, amount) {
  amount = r2(amount);
  if (!(amount >= 1)) return { ok: false, status: 400, error: 'Enter an amount of at least 1.' };
  if (amount > MAX_TRANSFER) return { ok: false, status: 400, error: 'Amount is too large.' };
  if (!toUid || toUid === fromUid) return { ok: false, status: 400, error: 'Choose one of your referred users.' };
  const fromRef = db().collection('users').doc(fromUid), toRef = db().collection('users').doc(toUid);
  const now = new Date().toISOString();
  const out = await db().runTransaction(async (tx) => {
    const [f, t] = await Promise.all([tx.get(fromRef), tx.get(toRef)]);
    if (!f.exists || !t.exists) return { ok: false, status: 404, error: 'Account not found.' };
    const fd = f.data(), td = t.data();
    if (!roleCanRefer(fd)) return { ok: false, status: 403, error: 'Your account cannot transfer.' };
    if (td.referredBy !== fromUid) return { ok: false, status: 403, error: 'This user is not in your referral list.' };
    const fb = Number(fd.balance || 0);
    if (fb < amount) return { ok: false, status: 402, error: 'Not enough balance.' };
    const fa = r2(fb - amount), ta = r2(Number(td.balance || 0) + amount);
    tx.set(fromRef, { balance: fa, adminLog: [...(fd.adminLog || []), { delta: -amount, note: `Transfer to referred user ${td.profileName || td.email || toUid}`, resultingBalance: fa, at: now }] }, { merge: true });
    tx.set(toRef, { balance: ta, adminLog: [...(td.adminLog || []), { delta: amount, note: `Transfer from referrer ${fd.profileName || fd.email || fromUid}`, resultingBalance: ta, at: now }] }, { merge: true });
    return { ok: true, fromBalance: fa, toBalance: ta, toName: td.profileName || td.email || '' };
  });
  if (out.ok) { invalidateUserDoc(fromUid, { history: false, balance: true }); invalidateUserDoc(toUid, { history: false, balance: true }); }
  return out;
}
