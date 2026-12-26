// SUB RESELLER: only a PRO RESELLER can create them (800 diamonds each), set their profit %, and send them balance.
//   sub price = pro price + profit % (10..100, change any time)   (e.g. 5 + 10% = 5.50)  -> 5 stays with the dashboard owner, 0.50 goes to the pro
import express from 'express';
import admin from 'firebase-admin';
import { asyncHandler } from '../src/asyncHandler.js';
import { db, requireFirebaseUid, userCors } from '../src/firebase.js';
import { rateLimit } from '../src/security.js';
import { invalidateUserDoc } from '../src/userCache.js';
import { createManagedAccount, resetPassword, setLoginDisabled } from '../src/managedAccounts.js';
import { SUB_CREATE_COST, SUB_MIN_TRANSFER, SUB_PROFIT_STEPS, SUB_PROFIT_MIN, SUB_PROFIT_MAX, MAX_TRANSFER, cleanSetPercent, r2 } from '../src/pricing.js';
import { telegramNotify, esc } from '../src/telegram.js';

const router = express.Router();
router.use(userCors);
router.use(requireFirebaseUid);

router.use(asyncHandler(async (req, res, next) => {
  const s = await db().collection('users').doc(req.uid).get();
  const d = s.exists ? s.data() : {};
  if ((d.role || 'user') !== 'pro_reseller') return res.status(403).json({ success: false, code: 'NOT_PRO', error: 'Sub Reseller is only for PRO RESELLER accounts.' });
  req.pro = d;
  next();
}));

const rowOf = (id, u) => ({
  uid: id, username: u.loginName || '', name: u.profileName || '', percent: Number(u.profitPercent ?? 0),
  balance: r2(u.balance || 0), keys: Number(u.totalKeysBought || 0), spent: r2(u.totalSpent || 0),
  profit: r2(u.profitGenerated || 0), createdAt: u.createdAt || '',
});

router.get('/me', asyncHandler(async (req, res) => {
  const q = await db().collection('users').where('parentUid', '==', req.uid).limit(300).get();
  const subs = q.docs.filter((x) => x.data().role === 'sub_reseller').map((x) => rowOf(x.id, x.data()))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  res.json({
    success: true, cost: SUB_CREATE_COST, minTransfer: SUB_MIN_TRANSFER, percents: SUB_PROFIT_STEPS, minPercent: SUB_PROFIT_MIN, maxPercent: SUB_PROFIT_MAX,
    balance: r2(req.pro.balance || 0), earnings: r2(req.pro.subEarnings || 0), subs,
  });
}));

router.post('/create', rateLimit({ windowMs: 10 * 60_000, max: 10, name: 'sub-create' }), asyncHandler(async (req, res) => {
  const pct = req.body?.percent === undefined ? 10 : cleanSetPercent(req.body.percent);
  if (pct == null) return res.status(400).json({ success: false, error: `Profit must be a whole number from ${SUB_PROFIT_MIN} to ${SUB_PROFIT_MAX} %.` });
  const proRef = db().collection('users').doc(req.uid);
  const now = new Date().toISOString();
  const out = await db().runTransaction(async (tx) => {
    const s = await tx.get(proRef);
    const d = s.data() || {};
    if (!['pro_reseller','pro_admin'].includes(d.role)) return { status: 403, error: 'Only PRO RESELLER can create sub resellers.' };
    const bal = Number(d.balance || 0);
    if (bal < SUB_CREATE_COST) return { status: 402, error: `Not enough balance. A Sub Reseller costs 💎 ${SUB_CREATE_COST}.`, balance: bal, required: SUB_CREATE_COST };
    const after = r2(bal - SUB_CREATE_COST);
    tx.set(proRef, { balance: after, adminLog: [...(d.adminLog || []), { delta: -SUB_CREATE_COST, note: 'Created a Sub Reseller', resultingBalance: after, at: now }] }, { merge: true });
    return { ok: true, after };
  });
  if (!out.ok) return res.status(out.status).json({ success: false, error: out.error, balance: out.balance, required: out.required });
  invalidateUserDoc(req.uid, { history: false, balance: true });

  try {
    const a = await createManagedAccount({ kind: 'sub', username: req.body?.username, name: String(req.body?.name || '').trim(), parentUid: req.uid, profitPercent: pct, createdBy: 'pro:' + req.uid });
    telegramNotify(`🧩 <b>SUB RESELLER CREATED</b>\nPro: <code>${esc(req.uid)}</code>\nLogin: <code>${esc(a.username)}</code> · ${pct}%`, 'reseller');
    res.json({ success: true, username: a.username, password: a.password, uid: a.uid, percent: pct, balance: out.after });
  } catch (e) {
    await proRef.set({ balance: admin.firestore.FieldValue.increment(SUB_CREATE_COST) }, { merge: true });   // refund
    invalidateUserDoc(req.uid, { history: false, balance: true });
    if (e && e.message === 'USERNAME_TAKEN') return res.status(409).json({ success: false, error: 'That username is already taken. Diamonds returned.' });
    if (e && e.status === 400) return res.status(400).json({ success: false, error: e.message + ' Diamonds returned.' });
    console.error('[sub-reseller] create failed, refunded:', e?.message || e);
    res.status(500).json({ success: false, error: 'Could not create the Sub Reseller. Your diamonds were returned, please try again.' });
  }
}));

async function ownSub(req, res) {
  const uid = String(req.body?.uid || '');
  const s = uid ? await db().collection('users').doc(uid).get() : null;
  if (!s || !s.exists || s.data().parentUid !== req.uid || s.data().role !== 'sub_reseller') { res.status(404).json({ success: false, error: 'Sub reseller not found.' }); return null; }
  return { id: uid, data: s.data() };
}

router.post('/percent', asyncHandler(async (req, res) => {
  const pct = cleanSetPercent(req.body?.percent);
  if (pct == null) return res.status(400).json({ success: false, error: `Profit must be a whole number from ${SUB_PROFIT_MIN} to ${SUB_PROFIT_MAX} %.` });
  const sub = await ownSub(req, res); if (!sub) return;
  await db().collection('users').doc(sub.id).set({ profitPercent: pct }, { merge: true });
  invalidateUserDoc(sub.id, { history: false });
  res.json({ success: true, uid: sub.id, percent: pct });
}));

router.post('/percent-all', asyncHandler(async (req, res) => {
  const pct = cleanSetPercent(req.body?.percent);
  if (pct == null) return res.status(400).json({ success: false, error: `Profit must be a whole number from ${SUB_PROFIT_MIN} to ${SUB_PROFIT_MAX} %.` });
  const q = await db().collection('users').where('parentUid', '==', req.uid).limit(300).get();
  const b = db().batch(); let n = 0;
  q.docs.filter((x) => x.data().role === 'sub_reseller').forEach((x) => { b.set(x.ref, { profitPercent: pct }, { merge: true }); n++; });
  if (n) await b.commit();
  q.docs.forEach((x) => invalidateUserDoc(x.id, { history: false }));
  res.json({ success: true, percent: pct, updated: n });
}));

router.post('/transfer', rateLimit({ windowMs: 10 * 60_000, max: 30, name: 'sub-transfer' }), asyncHandler(async (req, res) => {
  const amount = r2(req.body?.amount);
  if (!(amount >= SUB_MIN_TRANSFER)) return res.status(400).json({ success: false, error: `Minimum transfer is 💎 ${SUB_MIN_TRANSFER}.` });
  if (amount > MAX_TRANSFER) return res.status(400).json({ success: false, error: 'Amount is too large.' });
  const toUid = String(req.body?.uid || '');
  const fromRef = db().collection('users').doc(req.uid), toRef = db().collection('users').doc(toUid || '_');
  const now = new Date().toISOString();
  const out = await db().runTransaction(async (tx) => {
    const [f, t] = await Promise.all([tx.get(fromRef), tx.get(toRef)]);
    if (!f.exists || !t.exists) return { status: 404, error: 'Account not found.' };
    const fd = f.data(), td = t.data();
    if (!['pro_reseller','pro_admin'].includes(fd.role)) return { status: 403, error: 'Only PRO RESELLER can transfer.' };
    if (td.role !== 'sub_reseller' || td.parentUid !== req.uid) return { status: 403, error: 'This is not one of your sub resellers.' };
    if (fd.ban || fd.banned) return { status: 403, error: 'Your account is restricted.' };
    const fb = Number(fd.balance || 0);
    if (fb < amount) return { status: 402, error: 'Not enough balance.' };
    const fa = r2(fb - amount), ta = r2(Number(td.balance || 0) + amount);
    tx.set(fromRef, { balance: fa, adminLog: [...(fd.adminLog || []), { delta: -amount, note: `Transfer to sub reseller ${td.profileName || td.loginName || toUid}`, resultingBalance: fa, at: now }] }, { merge: true });
    tx.set(toRef, { balance: ta, adminLog: [...(td.adminLog || []), { delta: amount, note: `Transfer from pro ${fd.profileName || fd.loginName || req.uid}`, resultingBalance: ta, at: now }] }, { merge: true });
    return { ok: true, fa, ta, name: td.profileName || td.loginName || '' };
  });
  if (!out.ok) return res.status(out.status).json({ success: false, error: out.error });
  invalidateUserDoc(req.uid, { history: false, balance: true });
  invalidateUserDoc(toUid, { history: false, balance: true });
  res.json({ success: true, balance: out.fa, subBalance: out.ta, toName: out.name });
}));

router.post('/reset-password', rateLimit({ windowMs: 10 * 60_000, max: 10, name: 'sub-reset' }), asyncHandler(async (req, res) => {
  const sub = await ownSub(req, res); if (!sub) return;
  const c = await resetPassword(sub.id);
  if (!c) return res.status(404).json({ success: false, error: 'Login not found.' });
  res.json({ success: true, ...c });
}));

router.post('/disable', asyncHandler(async (req, res) => {
  const sub = await ownSub(req, res); if (!sub) return;
  await setLoginDisabled(sub.id, !!req.body?.disabled);
  res.json({ success: true, disabled: !!req.body?.disabled });
}));

export default router;
