// Webhook the receiving phone calls for every eSewa "money received" message.
import express from 'express';
import { asyncHandler } from '../src/asyncHandler.js';
import { db } from '../src/firebase.js';
import { webhookSecret, handleIncoming, safeEqual, payInfo, autoConfigured } from '../src/esewaAuto.js';

const router = express.Router();

// Open in a browser: https://<backend>/api/esewa/ping  -> shows if the new code is live and which env vars are set (no secret values).
router.get('/ping', (req, res) => res.json({
  success: true, feature: 'esewa-auto', live: true,
  configured: autoConfigured(),
  env: { ESEWA_WEBHOOK_SECRET: !!webhookSecret(), ESEWA_ID: !!payInfo().esewaId, ESEWA_ACCOUNT_NAME: !!payInfo().accountName },
}));

router.post('/incoming', asyncHandler(async (req, res) => {
  const given = req.headers['x-webhook-secret'] || req.body?.secret || req.query?.key || '';
  if (!webhookSecret() || !given || !safeEqual(given, webhookSecret())) return res.sendStatus(401);
  const r = await handleIncoming(req.body || {});
  res.status(r.ok ? 200 : 422).json({ success: !!r.ok, result: r.result || r.reason });
}));

// Debug (owner only): https://<backend>/api/esewa/debug?key=<ESEWA_WEBHOOK_SECRET>
// Shows the last SMS the backend received (and how it was parsed) + the waiting payment sessions.
router.get('/debug', asyncHandler(async (req, res) => {
  const given = req.headers['x-webhook-secret'] || req.query?.key || '';
  if (!webhookSecret() || !given || !safeEqual(String(given), webhookSecret())) return res.sendStatus(401);
  const inc = await db().collection('esewaIncoming').orderBy('receivedAt', 'desc').limit(10).get();
  const ses = await db().collection('topupQr').where('kind', '==', 'esewa-auto').limit(50).get();
  res.json({
    success: true,
    incomingSms: inc.docs.map((x) => ({ id: x.id, ...x.data() })),
    sessions: ses.docs.map((x) => { const d = x.data(); return { reqId: x.id, amount: d.amount, senderName: d.senderName, autoKey: d.autoKey, status: d.status, createdAt: d.createdAt }; })
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 10),
  });
}));
export default router;
