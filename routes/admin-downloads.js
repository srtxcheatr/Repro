// src by SRT X CHEATS. Copy right SRT X CHEATS
// Admin panel: download pages per product.   /api/admin/download-pages
import express from 'express';
import { asyncHandler } from '../src/asyncHandler.js';
import { requireAdmin, adminCors } from '../src/firebase.js';
import { rateLimit } from '../src/security.js';
import { getPage, savePage, deletePage, listPages, vimeoText } from '../src/downloadPages.js';

const router = express.Router();
router.use(adminCors);
router.use(rateLimit({ windowMs: 60_000, max: 90, name: 'admin-download-pages' }));
router.use(requireAdmin);

router.get('/', asyncHandler(async (req, res) => { res.json({ success: true, pages: await listPages() }); }));
router.get('/get', asyncHandler(async (req, res) => {
  const p = await getPage(String(req.query.row || ''));
  res.json({ success: true, versions: ((p && p.versions) || []).map((v) => ({ title: v.title, description: v.description, url: v.url, video: vimeoText(v.video) })) });
}));
router.post('/', asyncHandler(async (req, res) => {
  try {
    const r = await savePage(req.body?.row, req.body?.versions);
    res.json({ success: true, count: r.versions.length, removed: r.removed });
  } catch (e) { if (e.status) return res.status(e.status).json({ success: false, error: e.message }); throw e; }
}));
router.delete('/', asyncHandler(async (req, res) => { await deletePage(String(req.query.row || '').trim()); res.json({ success: true }); }));

export default router;
