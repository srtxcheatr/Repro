// Webhook the receiving phone calls for every eSewa "money received" message.
import express from 'express';
import { asyncHandler } from '../src/asyncHandler.js';
import { webhookSecret, handleIncoming, safeEqual } from '../src/esewaAuto.js';

const router = express.Router();
router.post('/incoming', asyncHandler(async (req, res) => {
  const given = req.headers['x-webhook-secret'] || req.body?.secret || req.query?.key || '';
  if (!webhookSecret() || !given || !safeEqual(given, webhookSecret())) return res.sendStatus(401);
  const r = await handleIncoming(req.body || {});
  res.status(r.ok ? 200 : 422).json({ success: !!r.ok, result: r.result || r.reason });
}));
export default router;
