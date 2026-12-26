// Admin panel: Telegram store bot.   /api/admin/store-bot
import express from 'express';
import { asyncHandler } from '../src/asyncHandler.js';
import { requireAdmin, adminCors } from '../src/firebase.js';
import { rateLimit } from '../src/security.js';
import { botStatus, saveBotToken, setBotEnabled, removeBot, registerStoreWebhook } from '../src/storeBot.js';

const router = express.Router();
router.use(adminCors);
router.use(rateLimit({ windowMs: 60_000, max: 60, name: 'admin-store-bot' }));
router.use(requireAdmin);

const send = (res, r) => res.status(r.ok ? 200 : 400).json({ success: !!r.ok, ...r });

router.get('/', asyncHandler(async (req, res) => res.json({ success: true, ...(await botStatus()) })));
router.post('/', asyncHandler(async (req, res) => send(res, await saveBotToken(req.body?.token))));
router.post('/enabled', asyncHandler(async (req, res) => send(res, await setBotEnabled(req.body?.enabled === true))));
router.post('/webhook', asyncHandler(async (req, res) => send(res, await registerStoreWebhook())));
router.delete('/', asyncHandler(async (req, res) => send(res, await removeBot())));

export default router;
