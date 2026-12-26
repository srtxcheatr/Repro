// src by SRT X CHEATS. Copy right SRT X CHEATS
// PROVIDER PRICE LIST: reads the supplier's `price_list` action, converts INR -> NRP and keeps the three store prices
// (user / reseller / pro reseller) of every product that was added from the provider (customProducts.providerSync = true).
//
//   USER      = price_user INR     x rate                  50 x 1.6 = 80.00           (no extra %)
//   RESELLER  = price_reseller INR x rate  + 5%            30 x 1.6 = 48 + 5%  = 50.40
//   PRO       = price_pro_inr INR  x rate  + 10% tax       20 x 1.6 = 32 + 10% = 35.20
//
// Refresh: every `intervalHours` (default 4) by the in-process timer, on demand (SYNC NOW) and again for the one product
// a customer is buying, BEFORE the balance check (see refreshForPurchase).
import { db } from './firebase.js';
import { invalidateCustomProductCache, invalidateMaintenanceCache, setProviderDown, providerDownNow } from './srt_storage_product.js';
import { normDuration, apiLabel } from './apiMatch.js';
import { sendNotification } from './notify.js';
import { providerUrl, providerFetch } from './providerUrl.js';

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const CFG_DOC = ['config', 'providerPricing'];
const STATE_DOC = ['config', 'providerPricingSync'];

export const DEFAULT_CFG = {
  enabled: true,
  rate: 1.6,          // 1 INR = 1.6 NRP
  userPct: 0,         // extra % on the user price (none)
  resellerPct: 5,     // extra % on the reseller price
  proPct: 10,         // pro reseller tax %
  proAdminPct: 5,     // pro admin profit %
  intervalHours: 12,  // background price check: the supplier allows 1-2 reads per day
  notifyMaintenance: true,
};

// ───────────────────────── config ─────────────────────────
let cfgMemo = null;
let cfgAt = 0;
export function sanitizeConfig(c = {}) {
  const num = (v, d, min, max) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : d; };
  return {
    enabled: c.enabled !== false,
    rate: num(c.rate, DEFAULT_CFG.rate, 0.01, 1000),
    userPct: num(c.userPct, DEFAULT_CFG.userPct, 0, 1000),
    resellerPct: num(c.resellerPct, DEFAULT_CFG.resellerPct, 0, 1000),
    proPct: num(c.proPct, DEFAULT_CFG.proPct, 0, 1000),
    proAdminPct: num(c.proAdminPct, DEFAULT_CFG.proAdminPct, 0, 1000),
    intervalHours: num(c.intervalHours, DEFAULT_CFG.intervalHours, 12, 168),   // never more often than twice a day
    notifyMaintenance: c.notifyMaintenance !== false,   // phone notification when a product goes into maintenance
  };
}
export async function getConfig({ fresh = false } = {}) {
  if (!fresh && cfgMemo && Date.now() - cfgAt < 30_000) return cfgMemo;
  let stored = {};
  try {
    const snap = await db().collection(CFG_DOC[0]).doc(CFG_DOC[1]).get();
    stored = snap.exists ? snap.data() : {};
  } catch (e) { console.error('[providerPricing] config read failed, using defaults:', e?.message || e); }
  cfgMemo = sanitizeConfig({ ...DEFAULT_CFG, ...stored });
  cfgAt = Date.now();
  return cfgMemo;
}
export async function saveConfig(patch) {
  const next = sanitizeConfig({ ...(await getConfig({ fresh: true })), ...patch });
  await db().collection(CFG_DOC[0]).doc(CFG_DOC[1]).set({ ...next, updatedAt: Date.now() }, { merge: true });
  cfgMemo = next; cfgAt = Date.now();
  return next;
}

// ───────────────────────── pricing math ─────────────────────────
const posNum = (v) => { const n = Number(String(v ?? '').replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) && n > 0 ? n : NaN; };

// d = { priceUser, priceReseller, priceProInr } (all INR). Returns NRP prices, or null when the user price is unusable.
export function calcTiers(d, cfg) {
  const u = posNum(d.priceUser);
  if (!Number.isFinite(u)) return null;
  const r = posNum(d.priceReseller);
  const p = posNum(d.priceProInr);
  const price = round2(u * cfg.rate * (1 + cfg.userPct / 100));
  const priceReseller = Number.isFinite(r) ? round2(r * cfg.rate * (1 + cfg.resellerPct / 100)) : price;
  const proBase = Number.isFinite(p) ? round2(p * cfg.rate) : null;
  const priceProReseller = Number.isFinite(p) ? round2(p * cfg.rate * (1 + cfg.proPct / 100)) : priceReseller;
  const proTax = proBase === null ? 0 : round2(priceProReseller - proBase);
  const priceProAdmin = Number.isFinite(p) ? round2(p * cfg.rate * (1 + cfg.proAdminPct / 100)) : priceProReseller;
  return { price, priceReseller, priceProReseller, priceProAdmin, proBaseNrp: proBase, proTaxNrp: proTax };
}

// ───────────────────────── provider access ─────────────────────────
const PROVIDER_URL = providerUrl;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// Normalises the `price_list` reply into [{ productId, name, status, maintenance, available, deviceType, gameName, link, image,
// durations:[{ duration, priceUser, priceReseller, priceProInr }] }]. Pro INR falls back to price_pro_credit x credit_rate.
export function normalizePriceList(json) {
  if (!json || typeof json !== 'object') return [];
  const list = Array.isArray(json.products) ? json.products : [];
  const creditRate = posNum(json.credit_rate);
  const out = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const productId = String(it.product_id ?? it.pid ?? it.id ?? '').trim();
    if (!productId) continue;
    const status = String(it.status ?? 'active').trim().toLowerCase();
    const maintenance = Number(it.maintenance) ? 1 : 0;
    const durations = [];
    for (const d of Array.isArray(it.durations) ? it.durations : []) {
      const duration = String(d?.duration ?? '').trim();
      if (!duration) continue;
      let proInr = posNum(d.price_pro_inr);
      if (!Number.isFinite(proInr) && Number.isFinite(posNum(d.price_pro_credit)) && Number.isFinite(creditRate)) proInr = posNum(d.price_pro_credit) * creditRate;
      // stock of this duration, when the supplier lists it (stock / available / in_stock / quantity ...)
      const rawStock = d.stock ?? d.available ?? d.in_stock ?? d.quantity ?? d.qty;
      const sold = (v) => v === 0 || v === false || /^(0|false|no|out[\s_-]*of[\s_-]*stock|sold[\s_-]*out|unavailable)$/i.test(String(v ?? '').trim());
      const stockKnown = rawStock !== undefined && rawStock !== null && rawStock !== '';
      const outOfStock = stockKnown && sold(rawStock);
      durations.push({
        duration, outOfStock, stockKnown,
        priceUser: posNum(d.price_user),
        priceReseller: posNum(d.price_reseller),
        priceProInr: proInr,
      });
    }
    out.push({
      productId,
      name: String(it.name ?? `Product ${productId}`).trim(),
      status, maintenance,
      available: status === 'active' && !maintenance,
      deviceType: String(it.device_type ?? '').trim(),
      gameName: String(it.game_name ?? '').trim(),
      link: String(it.link ?? it.links?.link ?? '').trim(),
      image: String(it.image ?? '').trim(),
      durations,
    });
  }
  return out;
}

let listMemo = null;       // { at, products, creditRate }
let listFlight = null;
let lastGoodAt = 0;        // last time the provider list was read successfully

const supplierDown = (status) => (status >= 500
  ? `The supplier server is not answering (HTTP ${status}). Try again later.`
  : `Provider price list HTTP ${status}`);

async function requestPriceList() {
  const API_KEY = process.env.RESELLER_API_KEY;
  const MASTER_KEY = process.env.RESELLER_MASTER_KEY;
  if (!API_KEY || !MASTER_KEY) throw new Error('RESELLER_API_KEY / RESELLER_MASTER_KEY missing');
  const res = await providerFetch({
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'x-master-key': MASTER_KEY, 'User-Agent': UA },
    body: new URLSearchParams({ api_key: API_KEY, action: 'price_list' }).toString(),
  }, { readOnly: true, timeoutMs: 30000 });
  const text = await res.text();
  if (res.status >= 400) throw new Error(supplierDown(res.status));
  let json;
  try { json = JSON.parse(text); } catch (_) { throw new Error('Provider price list is not JSON'); }
  if (json.status !== 'success') throw new Error(`Provider price list: ${String(json.message || json.error || json.status || 'failed').slice(0, 120)}`);
  const products = normalizePriceList(json);
  if (!products.length) throw new Error('Provider price list came back empty');
  return { at: Date.now(), products, creditRate: posNum(json.credit_rate) || null };
}

// The last good price list is kept in Firestore: the admin panel can still show / add products while the supplier server is down.
const LIST_CACHE = ['config', 'providerListCache'];
function saveListCache(r) {
  try {
    const json = JSON.stringify(r.products);
    if (json.length < 900_000) db().collection(LIST_CACHE[0]).doc(LIST_CACHE[1]).set({ at: r.at, creditRate: r.creditRate || null, json }).catch(() => {});
  } catch (_) { /* ignore */ }
}
export async function loadCachedPriceList() {
  try {
    const d = (await db().collection(LIST_CACHE[0]).doc(LIST_CACHE[1]).get()).data();
    if (!d || !d.json) return null;
    return { at: Number(d.at) || 0, creditRate: d.creditRate || null, products: JSON.parse(d.json), stale: true };
  } catch (_) { return null; }
}
// fresh list when the supplier answers, else the saved copy ({ stale: true })
export async function getListOrCache(opts) {
  try { return await fetchPriceList(opts); }
  catch (e) { const c = await loadCachedPriceList(); if (c) return c; throw e; }
}

// One request at a time; results younger than maxAgeMs are reused.
export async function fetchPriceList({ maxAgeMs = 0 } = {}) {
  if (listMemo && maxAgeMs && Date.now() - listMemo.at < maxAgeMs) return listMemo;
  if (!listFlight) {
    listFlight = requestPriceList()
      .then((r) => { listMemo = r; lastGoodAt = r.at; saveListCache(r); return r; })
      .finally(() => { listFlight = null; });
  }
  return listFlight;
}

// Flat rows for the admin panel: id, name, duration, price (auto), device type, status, price_user, price_reseller, price_pro_inr
export function flatRows(products, cfg) {
  const rows = [];
  for (const p of products) {
    for (const d of p.durations) {
      const t = calcTiers(d, cfg);
      rows.push({
        id: p.productId, name: p.name, duration: d.duration, device_type: p.deviceType, status: p.available ? 'active' : (p.maintenance ? 'maintenance' : p.status),
        price_user: Number.isFinite(d.priceUser) ? d.priceUser : null,
        price_reseller: Number.isFinite(d.priceReseller) ? d.priceReseller : null,
        price_pro_inr: Number.isFinite(d.priceProInr) ? d.priceProInr : null,
        price: t ? { user: t.price, reseller: t.priceReseller, pro: t.priceProReseller, proBase: t.proBaseNrp, proTax: t.proTaxNrp } : null,
      });
    }
  }
  return rows;
}

// ───────────────────────── applying prices to the store ─────────────────────────
const SAME_KEYS = ['providerOutOfStock', 'downloadLink', 'price', 'priceReseller', 'priceProReseller', 'priceProAdmin', 'proBaseNrp', 'proTaxNrp', 'providerStatus', 'providerMaintenance', 'providerMissing'];

// The provider's update / join link, only when it is a real http(s) URL.
export const apiLink = (v) => { const t = String(v ?? '').trim(); return /^https?:\/\/\S{3,480}$/i.test(t) ? t : ''; };

// Builds the patch for one stored duration from the provider's data. `prov` = provider product or undefined.
export function buildPatch(doc, prov, cfg, now = Date.now()) {
  const label = normDuration(apiLabel(doc));
  const d = prov && prov.durations.find((x) => normDuration(x.duration) === label);
  if (!prov || !d) return { providerMissing: true, providerSyncAt: now };
  const t = calcTiers(d, cfg);
  if (!t) return { providerMissing: true, providerSyncAt: now };
  // download link: taken from the provider only while the admin left it blank (a link typed by the admin is never touched)
  const link = apiLink(prov.link);
  const linkPatch = link && (!doc.downloadLink || doc.downloadLinkAuto === true) ? { downloadLink: link, downloadLinkAuto: true } : {};
  return {
    ...t, ...linkPatch,
    providerUserInr: d.priceUser,
    providerResellerInr: Number.isFinite(d.priceReseller) ? d.priceReseller : null,
    providerProInr: Number.isFinite(d.priceProInr) ? d.priceProInr : null,
    providerStatus: prov.status,
    providerMaintenance: !!prov.maintenance,
    providerMissing: false,
    providerOutOfStock: !!d.outOfStock,
    providerStockKnown: !!d.stockKnown,
    providerSyncAt: now,
  };
}

const changed = (doc, patch) => SAME_KEYS.some((k) => patch[k] !== undefined && doc[k] !== patch[k]);

async function applyToDocs(docs, products, cfg) {
  const byPid = new Map(products.map((p) => [String(p.productId), p]));
  const now = Date.now();
  let batch = db().batch(); let n = 0;
  const out = { checked: docs.length, updated: 0, priceChanges: 0, missing: 0 };
  const wentDown = new Set();
  const wentOut = new Set();
  for (const snap of docs) {
    const doc = snap.data();
    const patch = buildPatch(doc, byPid.get(String(doc.pid ?? '').trim()), cfg, now);
    // product just went into maintenance at the provider (it was fine at the last check) -> one phone notification per product
    if (doc.providerSyncAt && doc.providerMaintenance !== true && patch.providerMaintenance === true) wentDown.add(String(doc.row || doc.name || doc.pid));
    // a duration that just became out of stock (the supplier says 0 stock, or no longer lists it)
    if (doc.providerSyncAt && patch.providerMaintenance !== true && ((doc.providerOutOfStock !== true && patch.providerOutOfStock === true) || (doc.providerMissing !== true && patch.providerMissing === true))) {
      wentOut.add(`${doc.row || doc.name || doc.pid}${doc.duration ? ' — ' + doc.duration : ''}`);
    }
    if (patch.providerMissing) out.missing++;
    if (!changed(doc, patch)) continue;   // nothing new: no write
    if (['price', 'priceReseller', 'priceProReseller', 'priceProAdmin'].some((k) => patch[k] !== undefined && doc[k] !== patch[k])) out.priceChanges++;
    batch.set(snap.ref, patch, { merge: true });
    out.updated++;
    if (++n >= 400) { await batch.commit(); batch = db().batch(); n = 0; }
  }
  if (n) await batch.commit();
  // the provider list says this duration HAS stock again -> switch an automatic out-of-stock mark off right away
  try {
    const stockBack = docs.filter((sn) => { const d = sn.data(); const pr = byPid.get(String(d.pid ?? '').trim()); const dur = pr && pr.durations.find((x) => normDuration(x.duration) === normDuration(apiLabel(d))); return dur && dur.stockKnown && !dur.outOfStock && pr.available; });
    if (stockBack.length) {
      const marks = await db().getAll(...stockBack.map((sn) => db().collection('productStatus').doc(sn.id)));
      const b2 = db().batch(); let k = 0;
      marks.forEach((m) => { const x = m.exists ? m.data() : null; if (x && x.outOfStock && x.outOfStockUntil) { b2.set(m.ref, { outOfStock: false, outOfStockUntil: null, outOfStockMessage: null }, { merge: true }); k++; } });
      if (k) { await b2.commit(); invalidateMaintenanceCache(); out.stockBack = k; }
    }
  } catch (e) { console.error('[providerPricing] stock-back check failed:', e?.message || e); }
  if (out.updated) invalidateCustomProductCache();
  if (cfg.notifyMaintenance !== false) {
    for (const label of wentOut) {
      sendNotification({ title: 'Out of stock', message: `${label} is out of stock at this time. We check again every ${cfg.intervalHours} hours, thanks 🙏`, type: 'announcement' })
        .catch((e) => console.error('[providerPricing] stock notice failed:', e?.message || e));
    }
    for (const name of wentDown) {
      sendNotification({ title: 'API in maintenance', message: `${name} is in maintenance at this time, thanks 🙏`, type: 'announcement' })
        .catch((e) => console.error('[providerPricing] maintenance notice failed:', e?.message || e));
    }
  }
  return out;
}

// ───────────────────────── 4 hour sync ─────────────────────────
// ───────────────────────── provider COST (action = "products") ─────────────────────────
// The catalogue answer lists, per product and duration, YOUR price at the supplier (what `buy` charges) and the wallet balance.
// That price is the exact cost of a key: it is saved as costInr / costNpr so profit is always correct.
export function parseCatalogue(json) {
  const costs = new Map();
  for (const p of Array.isArray(json?.products) ? json.products : []) {
    const pid = String(p?.product_id ?? p?.pid ?? '').trim();
    if (!pid) continue;
    for (const d of Array.isArray(p.durations) ? p.durations : []) {
      const inr = posNum(d?.price);
      if (Number.isFinite(inr) && d?.duration) costs.set(`${pid}|${normDuration(d.duration)}`, inr);
    }
  }
  const bal = Number(json?.balance);
  return { costs, balance: Number.isFinite(bal) ? bal : null, accountType: String(json?.account_type || '') };
}
async function requestCatalogue() {
  const API_KEY = process.env.RESELLER_API_KEY, MASTER_KEY = process.env.RESELLER_MASTER_KEY;
  if (!API_KEY || !MASTER_KEY) throw new Error('RESELLER_API_KEY / RESELLER_MASTER_KEY missing');
  const res = await providerFetch({
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'x-master-key': MASTER_KEY, 'User-Agent': UA },
    body: new URLSearchParams({ api_key: API_KEY, action: 'products' }).toString(),
  }, { readOnly: true, timeoutMs: 30000 });
  if (res.status >= 500) throw new Error(supplierDown(res.status));
  let json; try { json = JSON.parse(await res.text()); } catch (_) { throw new Error('Provider catalogue is not JSON'); }
  if (json.status !== 'success') throw new Error(`Provider catalogue: ${String(json.msg || json.message || json.status || 'failed').slice(0, 120)}`);
  return json;
}
export async function syncCosts(cfg) {
  const cat = parseCatalogue(await requestCatalogue());
  const snap = await db().collection('customProducts').get();
  let batch = db().batch(); let n = 0, updated = 0;
  for (const doc of snap.docs) {
    const d = doc.data();
    const inr = cat.costs.get(`${String(d.pid ?? '').trim()}|${normDuration(apiLabel(d))}`);
    if (!Number.isFinite(inr)) continue;
    const costNpr = round2(inr * cfg.rate);
    if (d.costInr === inr && d.costNpr === costNpr) continue;
    batch.set(doc.ref, { costInr: inr, costNpr }, { merge: true });
    updated++;
    if (++n >= 400) { await batch.commit(); batch = db().batch(); n = 0; }
  }
  if (n) await batch.commit();
  if (cat.balance !== null) await db().collection('meta').doc('provider').set({ balance: cat.balance, updatedAt: Date.now(), accountType: cat.accountType }, { merge: true }).catch(() => {});
  if (updated) invalidateCustomProductCache();
  return { costsUpdated: updated, balance: cat.balance };
}

let syncing = null;
export async function readSyncState() {
  const s = await db().collection(STATE_DOC[0]).doc(STATE_DOC[1]).get();
  return s.exists ? s.data() : {};
}

async function doSync(reason) {
  const started = Date.now();
  const result = { at: started, reason, ok: false, checked: 0, updated: 0, priceChanges: 0, missing: 0, error: null };
  try {
    const cfg = await getConfig({ fresh: true });
    await loadProviderDown();                                   // shared flag (other instances / restart)
    result.stockCleared = await clearAutoStock().catch(() => 0);   // out-of-stock marks older than the check interval -> available again
    if (!cfg.enabled) { result.error = 'price sync is switched off'; return result; }
    // exact cost of every key (the supplier's catalogue price) + wallet balance; a failure here never stops the price sync
    try { Object.assign(result, await syncCosts(cfg)); } catch (e) { result.costError = String(e?.message || e).slice(0, 160); console.warn('[providerPricing] cost sync failed:', result.costError); }
    const snap = await db().collection('customProducts').where('providerSync', '==', true).get();
    if (!snap.size) { result.ok = true; return result; }
    // If the provider cannot be read nothing is changed (prices stay as they were).
    const list = await fetchPriceList();
    Object.assign(result, await applyToDocs(snap.docs, list.products, cfg), { ok: true });
    return result;
  } catch (e) {
    result.error = String(e?.message || e).slice(0, 300);
    console.error('[providerPricing] sync failed:', result.error);
    return result;
  } finally {
    result.ms = Date.now() - started;
    db().collection(STATE_DOC[0]).doc(STATE_DOC[1]).set(result).catch(() => {});
  }
}
export function syncNow(reason = 'manual') {
  if (!syncing) syncing = doSync(reason).finally(() => { syncing = null; });
  return syncing;
}

let timer = null;
export function startProviderPriceScheduler() {
  if (timer) return;
  const tick = async () => {
    try {
      const cfg = await getConfig({ fresh: true });
      const st = await readSyncState().catch(() => ({}));
      const wait = (st.ok === false && st.error ? Math.min(cfg.intervalHours, 2) : cfg.intervalHours) * 3600_000;
      if (cfg.enabled && Date.now() - Number(st.at || 0) >= wait - 30_000) await syncNow('scheduled');
    } catch (e) { console.error('[providerPricing] tick failed:', e?.message || e); }
  };
  setTimeout(tick, 25_000);                 // shortly after boot (a sleeping host wakes up late)
  timer = setInterval(tick, 10 * 60_000);   // checks every 10 min, runs once the interval (12 h) has passed
  timer.unref?.();
}

// ───────────────────────── purchase time check ─────────────────────────
// NO supplier request here any more: the supplier asks for the price list to be read only 1-2 times a day (the scheduled sync above).
// At purchase time we only look at what the last sync stored (stock / maintenance flags) and use the stored prices.
//   { skipped: true }                      no provider-synced product with that pid
//   { ok: true, local: true, available }   available=false when the supplier said "maintenance" at the last sync
export async function refreshForPurchase(pid) {
  const want = String(pid ?? '').trim();
  if (!want) return { skipped: true };
  const snap = await db().collection('customProducts').where('pid', '==', want).get();
  const docs = snap.docs.map((d) => d.data()).filter((d) => d.providerSync === true);
  if (!docs.length) return { skipped: true };
  const down = docs.some((d) => d.providerMaintenance === true || (d.providerStatus && d.providerStatus !== 'active'));
  return { ok: true, local: true, found: true, available: !down };
}

// ───────────────────────── adding a provider product to the store ─────────────────────────
export function tagsFromDevice(...texts) {
  const t = texts.filter(Boolean).join(' ');
  const out = [];
  if (/non\s*-?\s*root/i.test(t)) out.push('NONROOT');
  if (/root/i.test(t.replace(/non\s*-?\s*root/gi, ''))) out.push('ROOT');
  if (/\bios\b|iphone/i.test(t)) out.push('IOS');
  if (/\bpc\b|windows|emulator|laptop/i.test(t)) out.push('PC');
  return out;
}

// Builds the customProducts documents for the chosen durations. Pure (no Firestore) so it can be tested.
export function buildStoreDocs({ prov, durations, row, image, downloadLink, tags, cfg, now = Date.now() }) {
  const autoLink = !downloadLink ? apiLink(prov.link) : '';   // blank -> use the provider's link
  const chosen = prov.durations.filter((d) => !durations || !durations.length || durations.some((x) => normDuration(x) === normDuration(d.duration)));
  return chosen.map((d, i) => {
    const t = calcTiers(d, cfg);
    if (!t) throw new Error(`"${d.duration}" has no usable user price on the provider list`);
    const sku = `custom_${prov.productId}_${i + 1}_${now.toString(36)}`;
    return {
      sku,
      doc: {
        pid: String(prov.productId), row, name: row, duration: d.duration, apiDuration: d.duration,
        ...t, image, tags, createdAt: now,
        ...(downloadLink ? { downloadLink } : (autoLink ? { downloadLink: autoLink, downloadLinkAuto: true } : {})),
        providerSync: true, providerSyncAt: now, providerStatus: prov.status, providerMaintenance: !!prov.maintenance, providerMissing: false,
        providerUserInr: d.priceUser,
        providerResellerInr: Number.isFinite(d.priceReseller) ? d.priceReseller : null,
        providerProInr: Number.isFinite(d.priceProInr) ? d.priceProInr : null,
        providerDevice: prov.deviceType || '',
      },
    };
  });
}

// ───────────────────────── provider down / out of stock (automatic, re-checked every `intervalHours`) ─────────────────────────
const DOWN_DOC = ['meta', 'providerDown'];
const DOWN_TEXT = 'API in maintenance at this time, thanks 🙏';

// The supplier refused a buy because of ITS side (no credits ...): all API products show maintenance for `intervalHours`,
// then the next purchase tries again (and sets it again if it still fails). One phone notification when it starts.
export async function markProviderDown(reason = 'provider error') {
  const cfg = await getConfig().catch(() => DEFAULT_CFG);
  const wasDown = !!providerDownNow();
  const until = Date.now() + cfg.intervalHours * 3600_000;
  setProviderDown(until, DOWN_TEXT);
  await db().collection(DOWN_DOC[0]).doc(DOWN_DOC[1]).set({ until, reason: String(reason).slice(0, 200), at: Date.now() }).catch(() => {});
  if (!wasDown && cfg.notifyMaintenance !== false) {
    const last = Number((await db().collection(DOWN_DOC[0]).doc(DOWN_DOC[1]).get().catch(() => null))?.data()?.notifiedAt || 0);
    if (Date.now() - last > 12 * 3600_000) {          // the 4 hour re-check may fail again: do not repeat the notice
      await db().collection(DOWN_DOC[0]).doc(DOWN_DOC[1]).set({ notifiedAt: Date.now() }, { merge: true }).catch(() => {});
      sendNotification({ title: 'API in maintenance', message: DOWN_TEXT, type: 'announcement' }).catch(() => {});
    }
  }
}
export async function clearProviderDown() {
  if (!providerDownNow()) return false;
  setProviderDown(0, '');
  await db().collection(DOWN_DOC[0]).doc(DOWN_DOC[1]).set({ until: 0, clearedAt: Date.now() }, { merge: true }).catch(() => {});
  return true;
}
// other server instances / restarts: read the flag back from Firestore
export async function loadProviderDown() {
  // The whole-store maintenance mode is gone (only the product that failed is marked): clear an old flag that may still be stored.
  try {
    setProviderDown(0, '');
    const d = (await db().collection(DOWN_DOC[0]).doc(DOWN_DOC[1]).get()).data();
    if (d && Number(d.until) > Date.now()) await db().collection(DOWN_DOC[0]).doc(DOWN_DOC[1]).set({ until: 0, clearedAt: Date.now() }, { merge: true });
  } catch (_) { /* keep going */ }
}

// Automatic out-of-stock marks (productStatus.outOfStockUntil) that are due: switch the duration back on. Manual ones have no outOfStockUntil.
// force = also clear the ones that are not due yet (admin "re-check now").
export async function clearAutoStock({ force = false } = {}) {
  const snap = await db().collection('productStatus').where('outOfStockUntil', force ? '>' : '<=', force ? 0 : Date.now()).get();
  let n = 0; let batch = db().batch();
  for (const d of snap.docs) {
    const x = d.data();
    if (!x.outOfStock || !x.outOfStockUntil) continue;
    batch.set(d.ref, { outOfStock: false, outOfStockUntil: null, outOfStockMessage: null }, { merge: true });
    if (++n % 400 === 0) { await batch.commit(); batch = db().batch(); }
  }
  if (n) await batch.commit();
  if (n) invalidateMaintenanceCache();
  return n;
}
