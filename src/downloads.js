// src by SRT X CHEATS. Copy right SRT X CHEATS
// Public data for the store's download page:  GET /api/downloads/page?p=<product name>
import express from 'express';
import { asyncHandler } from '../src/asyncHandler.js';
import { userCors } from '../src/firebase.js';
import { rateLimit } from '../src/security.js';
import { getPublicPage } from '../src/downloadPages.js';

const router = express.Router();
router.use(userCors);
router.use(rateLimit({ windowMs: 60_000, max: 60, name: 'download-page' }));

router.get('/page', asyncHandler(async (req, res) => {
  const page = await getPublicPage(String(req.query.p || ''));
  if (!page) return res.status(404).json({ success: false, error: 'Product not found' });
  res.set('Cache-Control', 'public, max-age=30');
  res.json({ success: true, ...page });
}));

export default router;
