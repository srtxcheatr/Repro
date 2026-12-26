// A USER or RESELLER buys a PRO RESELLER login (username + password) for 800 diamonds.
import express from 'express';
import admin from 'firebase-admin';
import { asyncHandler } from '../src/asyncHandler.js';
import { db, requireFirebaseUid, userCors } from '../src/firebase.js';
import { rateLimit } from '../src/security.js';
import { invalidateUserDoc } from '../src/userCache.js';
import { createManagedAccount, resetPassword } from '../src/managedAccounts.js';
import { PRO_ID_COST, r2 } from '../src/pricing.js';
import { telegramNotify, esc } from '../src/telegram.js';

const router = express.Router();
router.use(userCors);
router.use(requireFirebaseUid);

const CAN_BUY = new Set(['user', 'reseller']);

router.get('/mine', asyncHandler(async (req, res) => {
  const me = await db().collection('users').doc(req.uid).get();
  const role = me.exists ? (me.data().role || 'user') : 'user';
  const q = await db().collection('users').where('ownerUid', '==', req.uid).limit(100).get();
  const withUid = q.docs.filter((x) => ['pro_reseller','pro_admin'].includes(x.data().role)).map((x) => {
    const u = x.data();
    return { uid: x.id, username: u.loginName || '', name: u.profileName || '', balance: r2(u.balance || 0), keys: Number(u.totalKeysBought || 0), createdAt: u.createdAt || '' };
  }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  res.json({ success: true, cost: PRO_ID_COST, canBuy: CAN_BUY.has(role) && !(me.exists && me.data().managed), balance: me.exists ? r2(me.data().balance || 0) : 0, ids: withUid });
}));

router.post('/buy', rateLimit({ windowMs: 10 * 60_000, max: 6, name: 'pro-id-buy' }), asyncHandler(async (req, res) => {
  const userRef = db().collection('users').doc(req.uid);
  const now = new Date().toISOString();
  const out = await db().runTransaction(async (tx) => {
    const s = await tx.get(userRef);
    if (!s.exists) return { status: 404, error: 'Account not found.' };
    const d = s.data();
    if (!CAN_BUY.has(d.role || 'user') || d.managed) return { status: 403, error: 'Only a normal user or reseller account can buy a PRO ID.' };
    if (d.ban || d.banned) return { status: 403, error: 'Your account is restricted.' };
    const bal = Number(d.balance || 0);
    if (bal < PRO_ID_COST) return { status: 402, error: `Not enough balance. A PRO ID costs 💎 ${PRO_ID_COST}.`, balance: bal, required: PRO_ID_COST };
    const after = r2(bal - PRO_ID_COST);
    tx.set(userRef, { balance: after, adminLog: [...(d.adminLog || []), { delta: -PRO_ID_COST, note: 'Bought a PRO RESELLER login', resultingBalance: after, at: now }] }, { merge: true });
    return { ok: true, after, d };
  });
  if (!out.ok) return res.status(out.status).json({ success: false, error: out.error, balance: out.balance, required: out.required });
  invalidateUserDoc(req.uid, { history: false, balance: true });

  let acct;
  try {
    acct = await createManagedAccount({ kind: 'pro', name: String(req.body?.name || '').trim(), ownerUid: req.uid, createdBy: 'purchase' });
  } catch (e) {
    // account could not be made: give the diamonds back
    await userRef.set({ balance: admin.firestore.FieldValue.increment(PRO_ID_COST) }, { merge: true });
    invalidateUserDoc(req.uid, { history: false, balance: true });
    console.error('[pro-id] create failed, refunded:', e?.message || e);
    return res.status(500).json({ success: false, error: 'Could not create the PRO ID. Your diamonds were returned, please try again.' });
  }
  telegramNotify(`💎 <b>PRO ID BOUGHT</b>\n✉️ ${esc(out.d.email || req.email || '—')}\n🆔 <code>${esc(req.uid)}</code>\n→ login <code>${esc(acct.username)}</code> (💎 ${PRO_ID_COST})`, 'reseller');
  res.json({ success: true, username: acct.username, password: acct.password, uid: acct.uid, balance: out.after });
}));

router.post('/reset-password', rateLimit({ windowMs: 10 * 60_000, max: 10, name: 'pro-id-reset' }), asyncHandler(async (req, res) => {
  const uid = String(req.body?.uid || '');
  const t = uid ? await db().collection('users').doc(uid).get() : null;
  if (!t || !t.exists || t.data().ownerUid !== req.uid || !['pro_reseller','pro_admin'].includes(t.data().role)) return res.status(404).json({ success: false, error: 'PRO ID not found.' });
  const c = await resetPassword(uid);
  if (!c) return res.status(404).json({ success: false, error: 'PRO ID not found.' });
  res.json({ success: true, ...c });
}));

export default router;
