// src by SRT X CHEATS. Copy right SRT X CHEATS
import { CATALOG } from './catalog1.js';
import { CATALOG_RESELLER } from './catalog2.js';
import { CATALOG_PRO } from './catalog3.js';
import { db } from './firebase.js';
// src by SRT X CHEATS. Copy right SRT X CHEATS
import { cachedLoader, TTL } from './cache.js';
import { DEFAULT_FEATURES } from './shopSrc.js';
import { userFromPro, cleanProfitPercent, subSplit, r2 } from './pricing.js';

export { CATALOG, CATALOG_RESELLER, CATALOG_PRO };

export function catalogFind(sku, role = 'user', opts = {}) {
  let p;
  if (['pro_reseller','pro_admin'].includes(role) || role === 'sub_reseller') {
    p = CATALOG_PRO[sku] ?? CATALOG_RESELLER[sku] ?? CATALOG[sku] ?? null;
    if (p && role === 'sub_reseller') {
      const pct = cleanProfitPercent(opts.profitPercent);
      return pct == null ? { ...p, price: to2(CATALOG[sku]?.price ?? p.price) } : { ...p, price: subSplit(p.price, pct).price, proBasePrice: r2(p.price) };
    }
  } else if (role === 'reseller') {
    p = CATALOG_RESELLER[sku] ?? CATALOG[sku] ?? null;
  } else {
    p = CATALOG[sku] ?? null;       // user
  }
  if (p) return p;
  return applyCustomRole(customProductCache[sku], role, opts);
}

// prices are always whole paisa: 11.7383638 -> 11.74
const to2 = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? v : Math.round(Number(v) * 100) / 100);
export function tierPrice(p, role, opts = {}) {
  const pro = Number(p.priceProReseller);
  // PRO ADMIN = the provider's pro price in NRP, with no profit or tax added (TM products: cost + proAdminPct %, see above).
  if (role === 'pro_admin') {
    // second supplier (TM): my cost + the admin's "Pro admin %" (0 = exactly my cost)
    if (p.provider === 'tm' && Number(p.priceProAdmin) > 0) return to2(Number(p.priceProAdmin));
    const inr = Number(p.providerProInr);
    const cost = !p.apiPriced && Number(p.proBaseNrp) > 0 ? Number(p.proBaseNrp) : inr * (Number(process.env.INR_TO_NPR) || 1.6);
    if (cost > 0) return to2(cost);
    return to2(p.priceProReseller ?? p.priceReseller ?? p.price);   // no provider price stored
  }
  if (['pro_reseller','pro_admin'].includes(role)) return to2(p.priceProReseller ?? p.priceReseller ?? p.price);
  if (role === 'sub_reseller') {
    const pct = cleanProfitPercent(opts.profitPercent);
    if (pct == null) return to2(p.price);                          // unknown margin: safest is the user price
    return subSplit(tierPrice(p, 'pro_reseller'), pct).price;
  }
  // Provider-synced products carry three real prices (user / reseller / pro, INR -> NRP), use them as they are.
  if (p.providerSync === true) {
    if (role === 'reseller') return to2(p.priceReseller ?? p.price);
    return to2(p.price);
  }
  // RESELLER on older (hand-priced) products: the stored reseller price.
  if (role === 'reseller') return to2(p.priceReseller ?? p.price);
  // USER on older products: pro price x 3
  if (pro > 0) return userFromPro(pro);
  return to2(p.price);
}

function applyCustomRole(p, role, opts = {}) {
  if (!p) return null;
  const out = { ...p, price: tierPrice(p, role, opts) };
  if (role === 'sub_reseller' && cleanProfitPercent(opts.profitPercent) != null) out.proBasePrice = tierPrice(p, 'pro_reseller');
  return out;
}

export function catalogForRole(role = 'user') {
  if (['pro_reseller','pro_admin'].includes(role) || role === 'sub_reseller') return { ...CATALOG_RESELLER, ...CATALOG_PRO };
  if (role === 'reseller') return { ...CATALOG, ...CATALOG_RESELLER };
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  return CATALOG;
}

const overrides = cachedLoader(async () => {
  const snap = await db().collection('productStatus').get();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const map = {};
  snap.forEach((d) => { map[d.id] = d.data(); });
  return map;
}, { ttlMs: TTL.catalog, name: 'productStatus', versionKey: 'catalog' });

// src by SRT X CHEATS. Copy right SRT X CHEATS
// Automatic out-of-stock expires after 1h; manual ones have no outOfStockUntil.
const stockFlag = (d) => !!d.outOfStock && !(d.outOfStockUntil && d.outOfStockUntil <= Date.now());

export function getMaintenanceOverrides() {
  return overrides.get();
}

export function invalidateMaintenanceCache() {
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  overrides.invalidate();
}

let ratingsMemo = null;

// src by SRT X CHEATS. Copy right SRT X CHEATS
const feedbackStore = cachedLoader(async () => {
  const snap = await db().collection('feedback').get();
  const docs = new Map();
  snap.forEach((d) => docs.set(d.id, d.data()));
  ratingsMemo = null;
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  return docs;
}, { ttlMs: TTL.feedback, name: 'feedback', versionKey: 'feedback' });

async function getProductRatings() {
  const docs = await feedbackStore.get();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (ratingsMemo) return ratingsMemo;

  const sums = {};
  for (const f of docs.values()) {
    if (!f.row || !f.stars) continue;
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    if (!sums[f.row]) sums[f.row] = { total: 0, count: 0 };
    sums[f.row].total += Number(f.stars);
    sums[f.row].count += 1;
  }
  const map = {};
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  for (const [row, s] of Object.entries(sums)) {
    map[row] = { rating: Math.round((s.total / s.count) * 10) / 10, reviewCount: s.count };
  }
  ratingsMemo = map;
  return map;
// src by SRT X CHEATS. Copy right SRT X CHEATS
}

export async function getFeedbackList({ row = null, limit = 300 } = {}) {
  const docs = await feedbackStore.get();
  let items = [...docs.values()].filter((f) => f.createdAt);
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  items.sort((a, b) => b.createdAt - a.createdAt);
  items = items.slice(0, limit);
  return row ? items.filter((f) => f.row === row) : items;
}

// src by SRT X CHEATS. Copy right SRT X CHEATS
export function recordFeedback(id, doc) {
  feedbackStore.patch((docs) => { docs.set(id, doc); return docs; });
  ratingsMemo = null;
}

// src by SRT X CHEATS. Copy right SRT X CHEATS
export function invalidateRatingCache() {
  feedbackStore.invalidate();
  ratingsMemo = null;
}

// src by SRT X CHEATS. Copy right SRT X CHEATS
let customProductCache = {};

const customProducts = cachedLoader(async () => {
  const snap = await db().collection('customProducts').get();
  const map = {};
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  snap.forEach((d) => { map[d.id] = d.data(); });
  customProductCache = map;
  return map;
}, { ttlMs: TTL.catalog, name: 'customProducts', versionKey: 'catalog' });

// src by SRT X CHEATS. Copy right SRT X CHEATS
export const getCustomProductsCached = () => customProducts.get();

function refreshCustomProducts() {
  return customProducts.get();
}
// src by SRT X CHEATS. Copy right SRT X CHEATS

export function invalidateCustomProductCache() {
  customProducts.invalidate();
}

// src by SRT X CHEATS. Copy right SRT X CHEATS
export async function findCustomProductFresh(sku, role = 'user', opts = {}) {
  if (!sku) return null;
  const snap = await db().collection('customProducts').doc(sku).get();
  return snap.exists ? applyCustomRole(snap.data(), role, opts) : null;
}
// src by SRT X CHEATS. Copy right SRT X CHEATS

export async function getCustomProductRaw(sku) {
  const snap = await db().collection('customProducts').doc(sku).get();
  return snap.exists ? snap.data() : null;
}
// src by SRT X CHEATS. Copy right SRT X CHEATS

export async function deleteCustomProduct(sku) {
  await db().collection('customProducts').doc(sku).delete();
  invalidateCustomProductCache();
}
// src by SRT X CHEATS. Copy right SRT X CHEATS

const whatsappProducts = cachedLoader(async () => {
  const snap = await db().collection('whatsappProducts').get();
  const map = {};
  snap.forEach((d) => { map[d.id] = d.data(); });
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  return map;
}, { ttlMs: TTL.catalog, name: 'whatsappProducts', versionKey: 'catalog' });

function refreshWhatsappProducts() {
  return whatsappProducts.get();
// src by SRT X CHEATS. Copy right SRT X CHEATS
}

export function invalidateWhatsappProductCache() {
  whatsappProducts.invalidate();
}
// src by SRT X CHEATS. Copy right SRT X CHEATS

export async function getWhatsappProductRaw(id) {
  const snap = await db().collection('whatsappProducts').doc(id).get();
  return snap.exists ? snap.data() : null;
}
// src by SRT X CHEATS. Copy right SRT X CHEATS

export async function deleteWhatsappProduct(id) {
  await db().collection('whatsappProducts').doc(id).delete();
  invalidateWhatsappProductCache();
}
// src by SRT X CHEATS. Copy right SRT X CHEATS


// src by SRT X CHEATS. Copy right SRT X CHEATS
// "Shop project" (store source code) products - own collection, own purchase flow (routes/shopsrc.js).
const shopSrcProducts = cachedLoader(async () => {
  const snap = await db().collection('shopSrcProducts').get();
  const map = {};
  snap.forEach((d) => { map[d.id] = d.data(); });
  return map;
}, { ttlMs: TTL.catalog, name: 'shopSrcProducts', versionKey: 'catalog' });

export function invalidateShopSrcProductCache() {
  shopSrcProducts.invalidate();
}

export async function getShopSrcProductRaw(id) {
  const snap = await db().collection('shopSrcProducts').doc(id).get();
  return snap.exists ? snap.data() : null;
}

export async function deleteShopSrcProduct(id) {
  await db().collection('shopSrcProducts').doc(id).delete();
  invalidateShopSrcProductCache();
}

// Manual-stock durations: the shown count is the number of keys left; 0 keys = sold out automatically.
// PROVIDER DOWN (e.g. "Insufficient credits" on the supplier side): every API product shows "API in maintenance" until `until`
let providerDown = { until: 0, message: '' };
export function setProviderDown(until, message = '') { providerDown = { until: Number(until) || 0, message }; invalidateCustomProductCache(); }
export const providerDownNow = () => (Date.now() < providerDown.until ? providerDown : null);

export function withStock(p) {
  const down = p && p.pid && !p.stockMode ? providerDownNow() : null;
  if (down) p = { ...p, maintenance: true, maintenanceMessage: down.message || 'API in maintenance at this time, thanks 🙏' };
  // a duration the provider no longer lists: shown as out of stock
  if (p && p.providerSync === true && p.providerMissing === true && !p.outOfStock) p = { ...p, outOfStock: true, outOfStockMessage: 'Out of stock — check back soon.' };
  if (p && p.providerSync === true && (p.providerMaintenance === true || (p.providerStatus && p.providerStatus !== 'active'))) {
    p = { ...p, maintenance: true, maintenanceMessage: p.maintenanceMessage || 'This product is temporarily under maintenance.' };
  }
  if (!p || !p.stockMode) return p;
  const stock = Math.max(0, Math.floor(Number(p.stock) || 0));
  return stock > 0 ? { ...p, stock } : { ...p, stock, outOfStock: true, outOfStockMessage: 'Out of stock — check back soon.' };
}

// Keeps the in-memory catalog's key count right after a sale / restock without re-reading Firestore.
export function adjustCustomStock(sku, delta) {
  customProducts.patch((map) => {
    if (map && map[sku]) map[sku] = { ...map[sku], stock: Math.max(0, (Number(map[sku].stock) || 0) + delta) };
    return map;
  });
}

export async function getLiveCatalog(role = 'user', opts = {}) {
  let base = { ...catalogForRole(role) };
  if (role === 'sub_reseller') {   // static entries: show the sub's marked-up price
    for (const [k, p] of Object.entries(base)) {
      const pct = cleanProfitPercent(opts.profitPercent);
      base[k] = pct == null ? { ...p, price: to2(CATALOG[k]?.price ?? p.price) } : { ...p, price: subSplit(p.price, pct).price };
    }
  }

  try {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const custom = await refreshCustomProducts();
    for (const [sku, p] of Object.entries(custom)) base[sku] = withStock(applyCustomRole(p, role, opts));
  } catch (e) {
    console.error('[catalog] custom products unavailable, showing static catalog only:', e);
  }
// src by SRT X CHEATS. Copy right SRT X CHEATS

  try {
    const whatsapp = await refreshWhatsappProducts();
    for (const [id, p] of Object.entries(whatsapp)) {
      base[id] = { ...applyCustomRole(p, role, opts), type: 'whatsapp', row: p.name, name: p.name };
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    }
  } catch (e) {
    console.error('[catalog] whatsapp products unavailable:', e);
  }

  try {
    const shop = await shopSrcProducts.get();
    for (const [id, p] of Object.entries(shop)) {
      base[id] = {
        ...applyCustomRole(p, role, opts), type: 'shopsrc', row: p.name, name: p.name, pinned: true,
        features: Array.isArray(p.features) && p.features.length ? p.features : DEFAULT_FEATURES,
      };
    }
  } catch (e) {
    console.error('[catalog] shop-source products unavailable:', e);
  }

  // src by SRT X CHEATS. Copy right SRT X CHEATS
  let overrides;
  try {
    overrides = await getMaintenanceOverrides();
  } catch (e) {
    console.error('[catalog] maintenance override lookup failed — showing the catalog without overrides:', e);
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    return applyRatings(base);
  }
  if (Object.keys(overrides).length === 0) return applyRatings(base);

  const merged = { ...base };
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  for (const sku of Object.keys(overrides)) {
    if (!merged[sku]) continue;
    const o = { ...overrides[sku] };
    if (o.outOfStock && !stockFlag(o)) { o.outOfStock = false; o.outOfStockMessage = undefined; }
    merged[sku] = {
      ...merged[sku],
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      maintenance: !!o.maintenance,
      maintenanceMessage: o.maintenance ? (o.maintenanceMessage || merged[sku].maintenanceMessage || 'This product is temporarily under maintenance.') : undefined,
      outOfStock: !!o.outOfStock || (merged[sku].stockMode === true && merged[sku].outOfStock === true),
      outOfStockMessage: (o.outOfStock || merged[sku].outOfStock) ? (o.outOfStockMessage || merged[sku].outOfStockMessage || 'Out of stock — check back soon.') : undefined,
      ...(o.image !== undefined ? { image: o.image } : {}),
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      ...(o.name !== undefined ? { name: o.name } : {}),
      ...(o.duration !== undefined ? { duration: o.duration } : {}),
      ...(o.pid !== undefined ? { pid: o.pid } : {}),
      ...(o.price !== undefined && !(role === 'pro_admin' && Number(merged[sku].providerProInr) > 0) ? { price: tierPrice(o, role, opts) } : {}),
    };
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  }
  return applyRatings(merged);
}

async function applyRatings(catalogObj) {
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  let ratings;
  try {
    ratings = await getProductRatings();
  } catch (e) {
    console.error('[catalog] rating lookup failed, showing catalog without ratings:', e);
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    return catalogObj;
  }
  const out = { ...catalogObj };
  for (const sku of Object.keys(out)) {
    const r = ratings[out[sku].row];
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    out[sku] = { ...out[sku], rating: r ? r.rating : null, reviewCount: r ? r.reviewCount : 0 };
  }
  return out;
}

// src by SRT X CHEATS. Copy right SRT X CHEATS
export async function getMaintenanceForSku(sku) {
  const snap = await db().collection('productStatus').doc(sku).get();
  if (!snap.exists) return { maintenance: false, outOfStock: false };
  const d = snap.data();
  return {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    maintenance: !!d.maintenance,
    maintenanceMessage: d.maintenanceMessage || null,
    outOfStock: stockFlag(d),
    outOfStockMessage: d.outOfStockMessage || null,
  };
// src by SRT X CHEATS. Copy right SRT X CHEATS
}
