// src by SRT X CHEATS. Copy right SRT X CHEATS
// Telegram STORE bot routes:  POST /api/telegram/store-webhook (Telegram -> us)   and   /api/store-bot/* (logged-in customer, website side)
import express from 'express';
import { asyncHandler } from '../src/asyncHandler.js';
import { requireFirebaseUid, userCors } from '../src/firebase.js';
import { rateLimit } from '../src/security.js';
import { createStoreLink, storeBotInfoFor, unlinkUid, verifyWebhookSecret, handleStoreUpdate } from '../src/storeBot.js';

// ---- Telegram webhook (mounted at /api/telegram) ----
export const webhookRouter = express.Router();
webhookRouter.post('/store-webhook', asyncHandler(async (req, res) => {
  if (!(await verifyWebhookSecret(req.headers['x-telegram-bot-api-secret-token']))) return res.sendStatus(401);
  res.sendStatus(200);                                   // answer Telegram first, work afterwards
  await handleStoreUpdate(req.body);
}));

// ---- website side (mounted at /api/store-bot) ----
const router = express.Router();
router.use(userCors);
router.use(requireFirebaseUid);

// is the bot on, is this account linked, is a verification code waiting?
router.get('/me', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await storeBotInfoFor(req.uid)) });
}));
// one-time link: opens the bot and connects this account by itself
router.post('/link', rateLimit({ windowMs: 10 * 60_000, max: 10, name: 'store-bot-link' }), asyncHandler(async (req, res) => {
  const url = await createStoreLink(req.uid);
  if (!url) return res.status(503).json({ success: false, error: 'The Telegram store bot is not available yet.' });
  res.json({ success: true, url });
}));
router.post('/unlink', asyncHandler(async (req, res) => {
  res.json({ success: true, wasLinked: await unlinkUid(req.uid) });
}));

export default router;
