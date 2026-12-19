// src by SRT X CHEATS. Copy right SRT X CHEATS
import express from 'express';
import { asyncHandler } from '../src/asyncHandler.js';
import { db, requireFirebaseUid, userCors } from '../src/firebase.js';
import { rateLimit } from '../src/security.js';
import { getUserDoc } from '../src/userCache.js';
import { ensureRefCode, findReferrer, attachReferral, normalizeRefCode, transferToReferral, roleCanRefer, FEE_PERCENT } from '../src/referral.js';

const router = express.Router();
router.use(userCors);

const firstName = (n) => String(n || '').trim().split(/\s+/)[0].slice(0, 20);
const maskEmail = (e) => { const [a, b] = String(e || '').split('@'); return b ? `${a.slice(0, 2)}***@${b}` : ''; };

// PUBLIC (used by the refer link page before login): is this code real? Shows only the referrer's first name.
router.get('/check', rateLimit({ windowMs: 10 * 60_000, max: 30, name: 'ref-check' }), asyncHandler(async (req, res) => {
  const ref = await findReferrer(normalizeRefCode(req.query.code));
  res.json({ success: true, valid: !!ref, by: ref ? firstName(ref.name) : '' });
}));

router.use(requireFirebaseUid);

// After ANY login (email or Google): the page sends the code it remembered from the refer link. Works only for brand-new accounts.
router.post('/claim', rateLimit({ windowMs: 10 * 60_000, max: 20, name: 'ref-claim' }), asyncHandler(async (req, res) => {
  const code = normalizeRefCode(req.body?.code);
  if (!code) return res.json({ success: true, applied: false, reason: 'no_code' });
  const r = await attachReferral(req.uid, code);
  res.json({ success: true, applied: !!r.ok, reason: r.reason || '', by: r.ok ? firstName(r.name) : '' });
}));

// My referral dashboard: my code, my referred users, what I earned.  (user / reseller / pro reseller)
router.get('/me', asyncHandler(async (req, res) => {
  const snap = await getUserDoc(req.uid);
  const d = snap.exists ? snap.data : {};
  const out = { success: true, role: d.role || 'user', eligible: roleCanRefer(d), percent: FEE_PERCENT, balance: Math.round(Number(d.balance || 0) * 100) / 100, referredBy: null };
  if (d.referredBy) {
    const r = await db().collection('users').doc(d.referredBy).get();
    out.referredBy = r.exists ? { name: firstName(r.data().profileName) } : null;
  }
  if (!out.eligible) return res.json(out);
  out.code = await ensureRefCode(req.uid);
  const q = await db().collection('users').where('referredBy', '==', req.uid).limit(300).get();
  out.earnings = Number(d.referralEarnings || 0);
  out.referrals = q.docs.map((x) => {
    const u = x.data();
    return { uid: x.id, name: u.profileName || '', email: maskEmail(u.email), joinedAt: u.referredAt || u.createdAt || '',
      balance: Number(u.balance || 0), keys: Number(u.totalKeysBought || 0), spent: Number(u.totalSpent || 0), role: u.role || 'user', fee: Number(u.referralFeePaid || 0) };
  }).sort((a, b) => String(b.joinedAt).localeCompare(String(a.joinedAt)));
  res.json(out);
}));

router.post('/transfer', rateLimit({ windowMs: 10 * 60_000, max: 30, name: 'ref-transfer' }), asyncHandler(async (req, res) => {
  const r = await transferToReferral(req.uid, String(req.body?.toUid || ''), Number(req.body?.amount));
  if (!r.ok) return res.status(r.status).json({ success: false, error: r.error });
  res.json({ success: true, balance: r.fromBalance, toName: r.toName });
}));

export default router;
