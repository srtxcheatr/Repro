// Webhook the receiving phone calls for every eSewa "money received" message.
import express from 'express';
import { asyncHandler } from '../src/asyncHandler.js';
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
export default router;
