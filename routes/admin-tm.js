// Admin panel: TM API provider.   /api/admin/tm
import express from 'express';
import { asyncHandler } from '../src/asyncHandler.js';
import { db, requireAdmin, adminCors } from '../src/firebase.js';
import { invalidateCustomProductCache } from '../src/srt_storage_product.js';
import { getTmConfig, saveTmConfig, fetchTmPlans } from '../src/tmProvider.js';

const router = express.Router();
router.use(adminCors);
router.use(requireAdmin);
const bad = (res, error) => res.status(400).json({ success: false, error });
const view = async () => { const { apiKey, ...c } = await getTmConfig(); return { ...c, hasKey: !!(apiKey || process.env.TMPANEL_API_KEY || process.env.TMPANEL_API_URL) }; };

router.get('/config', asyncHandler(async (req, res) => res.json({ success: true, config: await view() })));
const moneyR = (n) => Math.round(n * 100) / 100;
router.post('/config', asyncHandler(async (req, res) => {
  await saveTmConfig(req.body);
  // PRO ADMIN price = my cost + proAdminPct %. Re-price the TM products already in the store so the new % applies to them too.
  const c = await getTmConfig();
  const snap = await db().collection('customProducts').where('provider', '==', 'tm').get();
  const docs = snap.docs.filter((d) => Number(d.data().proBaseNrp) > 0);
  for (let i = 0; i < docs.length; i += 400) {
    const batch = db().batch();
    docs.slice(i, i + 400).forEach((d) => batch.set(d.ref, { priceProAdmin: moneyR(Number(d.data().proBaseNrp) * (1 + c.proAdminPct / 100)) }, { merge: true }));
    await batch.commit();
  }
  if (docs.length) invalidateCustomProductCache();
  res.json({ success: true, config: await view() });
}));
router.get('/plans', asyncHandler(async (req, res) => {
  try { res.json({ success: true, ...(await fetchTmPlans()) }); } catch (e) { bad(res, e.message); }
}));

// TM writes categories in fancy unicode letters, so normalise before matching
const tagOf = (category) => { const c = String(category || '').normalize('NFKC'); return /ios|iphone/i.test(c) ? 'IOS' : /\bpc\b|windows|emulator/i.test(c) ? 'PC' : /non[\s-]*root/i.test(c) ? 'NONROOT' : /root/i.test(c) ? 'ROOT' : 'NONROOT'; };

// one product (image + name) with the chosen plans; adding again updates the prices
router.post('/add', asyncHandler(async (req, res) => {
  const image = String(req.body?.image || '').trim();
  const row = String(req.body?.row || '').trim().slice(0, 120);
  const ids = (Array.isArray(req.body?.planIds) ? req.body.planIds : []).map(String).slice(0, 20);
  if (!/^https:\/\//.test(image)) return bad(res, 'Choose an image first.');
  if (!row || !ids.length) return bad(res, 'Product name and plans are required.');
  let plans;
  try { plans = (await fetchTmPlans()).plans.filter((p) => ids.includes(p.planId)); } catch (e) { return bad(res, e.message); }
  if (!plans.length) return bad(res, 'These plans are no longer offered.');
  const c = await getTmConfig();
  const money = (n) => Math.round(n * 100) / 100;
  const batch = db().batch();
  for (const p of plans) {
    const cost = money(p.price * c.rate);
    batch.set(db().collection('customProducts').doc(`tm_${p.planId}`), {
      provider: 'tm', tmPlanId: p.planId, pid: `77${p.productId}`, row, name: `${row} ${p.duration}`, duration: p.duration,
      price: money(cost * (1 + c.userPct / 100)), priceReseller: money(cost * (1 + c.resellerPct / 100)), priceProReseller: money(cost * (1 + c.proPct / 100)), priceProAdmin: money(cost * (1 + c.proAdminPct / 100)),
      proBaseNrp: cost, image, tags: [tagOf(p.category)], downloadLink: String(req.body?.downloadLink || '').trim().slice(0, 500), createdAt: Date.now(),
    }, { merge: true });
  }
  await batch.commit();
  invalidateCustomProductCache();
  res.json({ success: true, added: plans.length });
}));
export default router;
