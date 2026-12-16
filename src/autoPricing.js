// src by SRT X CHEATS. Copy right SRT X CHEATS
// AUTO PRICING: pulls the provider's live stock + reseller price (INR), converts to NRP and writes the
// three store tiers (pro reseller / reseller / user) onto every product that has autoPrice = true.
//
//   cost (NRP)   = providerR * rate                      9 * 1.6          = 14.40
//   pro reseller = cost + proPct%                        14.40 + 10%      = 15.84
//   reseller     = cost + resellerPct%                   14.40 + 50%      = 21.60
//   user         = reseller * userMultiplier             21.60 * 2        = 43.20
//   profit       = sold price - cost                     20 - (10*1.6)    = 4
import admin from 'firebase-admin';
import { db } from './firebase.js';
import { invalidateCustomProductCache } from './srt_storage_product.js';
import { normDuration, apiLabel } from './apiMatch.js';

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const CFG_DOC = ['config', 'autoPricing'];
const STATE_DOC = ['config', 'providerSync'];

export const DEFAULT_CFG = {
  enabled: true,
  rate: 1.6,            // 1 INR = 1.6 NRP
  proPct: 10,           // pro reseller margin on top of cost
  resellerPct: 50,      // reseller margin on top of cost
  userMultiplier: 2,    // user price = reseller price * this
  intervalMin: 60,      // background refresh
  tzOffsetMin: 345,     // Nepal (UTC+5:45) - "today" for the profit page starts at local midnight
};

// ───────────────────────── config ─────────────────────────
let cfgMemo = null;
let cfgAt = 0;
export async function getConfig({ fresh = false } = {}) {
  if (!fresh && cfgMemo && Date.now() - cfgAt < 30_000) return cfgMemo;
  let stored = {};
  try {
    const snap = await db().collection(CFG_DOC[0]).doc(CFG_DOC[1]).get();
    stored = snap.exists ? snap.data() : {};
  } catch (e) { console.error('[autoPricing] config read failed, using defaults:', e?.message || e); }
  cfgMemo = sanitizeConfig({ ...DEFAULT_CFG, ...stored });
  cfgAt = Date.now();
  return cfgMemo;
}

export function sanitizeConfig(c) {
  const num = (v, d, min, max) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : d; };
  return {
    enabled: c.enabled !== false,
    rate: num(c.rate, DEFAULT_CFG.rate, 0.01, 1000),
    proPct: num(c.proPct, DEFAULT_CFG.proPct, 0, 1000),
    resellerPct: num(c.resellerPct, DEFAULT_CFG.resellerPct, 0, 1000),
    userMultiplier: num(c.userMultiplier, DEFAULT_CFG.userMultiplier, 0.1, 100),
    intervalMin: Math.round(num(c.intervalMin, DEFAULT_CFG.intervalMin, 5, 1440)),
    tzOffsetMin: Math.round(num(c.tzOffsetMin, DEFAULT_CFG.tzOffsetMin, -720, 840)),
  };
}

export async function saveConfig(patch) {
  const next = sanitizeConfig({ ...(await getConfig({ fresh: true })), ...patch });
  await db().collection(CFG_DOC[0]).doc(CFG_DOC[1]).set({ ...next, updatedAt: Date.now() }, { merge: true });
  cfgMemo = next; cfgAt = Date.now();
  return next;
}

// ───────────────────────── pricing math ─────────────────────────
export function costNrp(providerR, cfg) { return round2(Number(providerR) * cfg.rate); }

export function calcTiers(providerR, cfg) {
  const r = Number(providerR);
  if (!Number.isFinite(r) || r <= 0) return null;
  const base = r * cfg.rate;
  const priceProReseller = round2(base * (1 + cfg.proPct / 100));
  const price = round2(priceProReseller * 3);          // user price = pro price x 3 (no reseller mode)
  const priceReseller = price;
  return { cost: round2(base), priceProReseller, priceReseller, price };
}

// ───────────────────────── provider access ─────────────────────────
const PROVIDER_URL = () => process.env.RESELLER_ENDPOINT || 'https://bantibhaiya.to/api/reseller_v1.php';

async function postProvider(fields) {
  const API_KEY = process.env.RESELLER_API_KEY;
  const MASTER_KEY = process.env.RESELLER_MASTER_KEY;
  if (!API_KEY || !MASTER_KEY) throw new Error('RESELLER_API_KEY / RESELLER_MASTER_KEY missing');
  const body = new URLSearchParams({ api_key: API_KEY, ...fields });
  const res = await fetch(PROVIDER_URL(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'x-master-key': MASTER_KEY,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    },
    body: body.toString(),
    signal: AbortSignal.timeout(15000),
    redirect: 'follow',
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* not json */ }
  return { status: res.status, text, json };
}

const num = (v) => {
  if (v === null || v === undefined) return NaN;
  const n = Number(String(v).replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) ? n : NaN;
};
const pick = (o, keys) => { for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return undefined; };

// Accepts the provider's JSON in any of the common shapes and returns
// [{ pid, name, durations:[{ label, stock, priceR, priceU }] }].
export function normalizeProviderPayload(json) {
  const roots = [];
  const walk = (v, depth = 0) => {
    if (depth > 4 || !v) return;
    if (Array.isArray(v)) { if (v.length && typeof v[0] === 'object') roots.push(v); v.forEach((x) => walk(x, depth + 1)); return; }
    if (typeof v === 'object') Object.values(v).forEach((x) => walk(x, depth + 1));
  };
  walk(json);

  const products = new Map();
  const add = (pid, name, d) => {
    pid = String(pid ?? '').trim();
    if (!pid || !d.label) return;
    if (!products.has(pid)) products.set(pid, { pid, name: String(name || `Product ${pid}`).trim(), durations: [] });
    const p = products.get(pid);
    if (name && p.name.startsWith('Product ')) p.name = String(name).trim();
    if (!p.durations.some((x) => normDuration(x.label) === normDuration(d.label))) p.durations.push(d);
  };

  for (const arr of roots) {
    for (const it of arr) {
      if (!it || typeof it !== 'object') continue;
      const pid = pick(it, ['pid', 'product_id', 'productId', 'id', 'PID']);
      const name = pick(it, ['product_name', 'name', 'title', 'product']);
      const nested = pick(it, ['durations', 'plans', 'variants', 'options', 'packages']);
      if (pid !== undefined && Array.isArray(nested)) {
        for (const d of nested) {
          const label = pick(d, ['duration', 'label', 'name', 'title']);
          const priceR = num(pick(d, ['reseller_price', 'r', 'R', 'reseller', 'price_reseller', 'price']));
          const priceU = num(pick(d, ['user_price', 'u', 'U', 'user', 'price_user']));
          const stock = num(pick(d, ['stock', 'available', 'qty', 'quantity']));
          if (label && Number.isFinite(priceR)) add(pid, name, { label: String(label).trim(), stock: Number.isFinite(stock) ? stock : null, priceR, priceU: Number.isFinite(priceU) ? priceU : null });
        }
      } else if (pid !== undefined) {
        const label = pick(it, ['duration', 'label', 'plan']);
        const priceR = num(pick(it, ['reseller_price', 'r', 'R', 'reseller', 'price_reseller', 'price']));
        const priceU = num(pick(it, ['user_price', 'u', 'U', 'user']));
        const stock = num(pick(it, ['stock', 'available', 'qty']));
        if (label && Number.isFinite(priceR)) add(pid, name, { label: String(label).trim(), stock: Number.isFinite(stock) ? stock : null, priceR, priceU: Number.isFinite(priceU) ? priceU : null });
      }
    }
  }
  return [...products.values()].filter((p) => p.durations.length);
}

// Parses the text the provider panel copies with "CLICK TO COPY ALL" (or a hand copy of the table):
//   XYZ CHEATS FF NONROOT   166   1 Hours [Stock: 908] | U: ₹22.5 | R: ₹9   3 Hours [Stock: 310] | U: ₹31.5 | R: ₹28 ...
// Works whether the product, pid and durations are on one line or spread over several lines.
const DUR_RE = /(\d+(?:\.\d+)?\s*(?:hours?|hrs?|days?|weeks?|months?|years?|minutes?|mins?))\s*\[\s*stock\s*:\s*(\d+)\s*\]\s*\|?\s*(?:u\s*:\s*[₹rs.\s]*([\d.,]+))?\s*\|?\s*(?:r\s*:\s*[₹rs.\s]*([\d.,]+))/gi;
const HEADER_RE = /^(product\s*name|pid|durations?\s*(and|&)\s*stock|product reference table.*)$/i;

export function parseProviderText(text) {
  const out = [];
  let cur = null;
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || HEADER_RE.test(line)) continue;
    const durs = [...line.matchAll(DUR_RE)];
    const rest = line.replace(DUR_RE, ' ').replace(/[|\t]+/g, ' ').replace(/\s+/g, ' ').trim();

    if (rest) {
      const pidOnly = rest.match(/^(?:pid\s*[:#-]?\s*)?(\d{1,7})$/i);
      if (pidOnly && cur && !cur.pid) cur.pid = pidOnly[1];
      else {
        const m = rest.match(/^(.*?)(?:\s+(?:pid\s*[:#-]?\s*)?(\d{1,7}))$/i);
        const name = (m ? m[1] : rest).trim();
        const pid = m ? m[2] : '';
        if (name && (!cur || cur.durations.length || (cur.pid && !pidOnly))) { cur = { pid, name, durations: [] }; out.push(cur); }
        else if (name && cur && !cur.durations.length && !cur.pid) { cur.name = `${cur.name} ${name}`.trim(); if (pid) cur.pid = pid; }
        else if (pid && cur && !cur.pid) cur.pid = pid;
      }
    }
    for (const d of durs) {
      if (!cur) { cur = { pid: '', name: 'Unnamed', durations: [] }; out.push(cur); }
      const toNum = (s) => num(String(s).replace(',', '.'));
      cur.durations.push({ label: d[1].replace(/\s+/g, ' ').trim(), stock: Number(d[2]), priceU: d[3] ? toNum(d[3]) : null, priceR: toNum(d[4]) });
    }
  }
  return out.filter((p) => p.pid && p.durations.length);
}

// Tries the provider's catalog endpoint. The reseller docs only show action=buy, so the list action name is
// configurable (RESELLER_LIST_ACTION) and a few common names are tried. Returns { products, action } or throws.
let providerMemo = null;
export async function fetchProviderCatalog({ maxAgeMs = 0 } = {}) {
  if (providerMemo && maxAgeMs && Date.now() - providerMemo.at < maxAgeMs) return providerMemo;
  const candidates = [...new Set([process.env.RESELLER_LIST_ACTION, 'products', 'list', 'stock', 'get_products', 'catalog'].filter(Boolean))];
  const errors = [];
  for (const action of candidates) {
    try {
      const r = await postProvider({ action });
      if (r.status >= 400 || !r.json) { errors.push(`${action}: HTTP ${r.status}`); continue; }
      const products = normalizeProviderPayload(r.json);
      if (products.length) { providerMemo = { products, action, at: Date.now() }; return providerMemo; }
      errors.push(`${action}: no products in reply`);
    } catch (e) { errors.push(`${action}: ${e.message}`); }
  }
  throw new Error(`Provider catalog not available through the API (${errors.join('; ').slice(0, 300)}). Use "Paste provider table" instead, or set RESELLER_LIST_ACTION.`);
}

// Keeps the last text-import around so hourly syncs can still use it when the API has no list action.
export async function saveProviderSnapshot(products, source) {
  await db().collection('config').doc('providerSnapshot').set({ products, source, at: Date.now() });
  providerMemo = { products, action: source, at: Date.now() };
}
async function loadProviderSnapshot() {
  const s = await db().collection('config').doc('providerSnapshot').get();
  return s.exists ? s.data() : null;
}

// ───────────────────────── sync ─────────────────────────
let syncing = null;
let lastSyncAt = 0;

export function syncState() { return { running: !!syncing, lastSyncAt }; }

export async function readSyncState() {
  const s = await db().collection(STATE_DOC[0]).doc(STATE_DOC[1]).get();
  return s.exists ? s.data() : {};
}

async function doSync(reason) {
  const cfg = await getConfig({ fresh: true });
  const startedAt = Date.now();
  const result = { at: startedAt, reason, ok: false, updated: 0, priceChanges: 0, stockChanges: 0, missing: 0, checked: 0, source: '', error: null };
  try {
    if (!cfg.enabled) { result.error = 'auto pricing is switched off'; return result; }
    const snap = await db().collection('customProducts').where('autoPrice', '==', true).get();
    result.checked = snap.size;
    if (!snap.size) { result.ok = true; result.source = 'none'; return result; }

    let cat;
    try { cat = await fetchProviderCatalog(); result.source = `api:${cat.action}`; }
    catch (e) {
      const stored = await loadProviderSnapshot();
      if (stored && Date.now() - stored.at < 6 * 3600_000) { cat = { products: stored.products }; result.source = `snapshot:${stored.source}`; }
      else throw e;
    }

    const byPid = new Map(cat.products.map((p) => [String(p.pid), p]));
    let batch = db().batch(); let n = 0;
    const flush = async () => { if (n) { await batch.commit(); batch = db().batch(); n = 0; } };

    for (const doc of snap.docs) {
      const p = doc.data();
      const prov = byPid.get(String(p.pid ?? '').trim());
      const d = prov?.durations.find((x) => normDuration(x.label) === normDuration(apiLabel(p)));
      const patch = { providerSyncAt: startedAt };
      if (!d && result.source.startsWith('snapshot')) continue;   // a pasted table may be partial: never hide products because of it
      if (!d) {
        // gone from the provider list -> cannot be delivered, hide it as out of stock until it comes back
        patch.providerStock = 0; patch.providerMissing = true; patch.outOfStock = true;
        patch.outOfStockMessage = 'Out of stock — check back soon.';
        result.missing++;
      } else {
        const tiers = calcTiers(d.priceR, cfg);
        if (!tiers) continue;
        const stock = d.stock === null ? null : Math.max(0, Math.floor(d.stock));
        Object.assign(patch, {
          providerR: d.priceR, providerU: d.priceU ?? null, providerStock: stock, providerMissing: false,
          costNrp: tiers.cost, price: tiers.price, priceReseller: tiers.priceReseller, priceProReseller: tiers.priceProReseller,
          outOfStock: stock !== null && stock <= 0,
          outOfStockMessage: stock !== null && stock <= 0 ? 'Out of stock — check back soon.' : admin.firestore.FieldValue.delete(),
        });
        if (p.price !== tiers.price || p.priceReseller !== tiers.priceReseller || p.priceProReseller !== tiers.priceProReseller) result.priceChanges++;
        if (p.providerStock !== stock) result.stockChanges++;
      }
      batch.set(doc.ref, patch, { merge: true });
      result.updated++;
      if (++n >= 400) await flush();
    }
    await flush();
    result.ok = true;
    if (result.priceChanges || result.stockChanges || result.missing) invalidateCustomProductCache();
    return result;
  } catch (e) {
    result.error = String(e?.message || e).slice(0, 300);
    console.error('[autoPricing] sync failed:', result.error);
    return result;
  } finally {
    result.ms = Date.now() - startedAt;
    lastSyncAt = Date.now();
    db().collection(STATE_DOC[0]).doc(STATE_DOC[1]).set(result).catch(() => {});
  }
}

export function syncProviderNow(reason = 'manual') {
  if (!syncing) syncing = doSync(reason).finally(() => { syncing = null; });
  return syncing;
}

// Called when a user buys: refresh only if the last refresh is older than maxAgeMs. Never throws, never blocks long.
export async function ensureFresh(maxAgeMs = 60_000, waitMs = 8000) {
  try {
    if (Date.now() - lastSyncAt < maxAgeMs) return;
    await Promise.race([syncProviderNow('purchase'), new Promise((r) => setTimeout(r, waitMs))]);
  } catch (e) { console.error('[autoPricing] ensureFresh failed:', e?.message || e); }
}

let timer = null;
export function startAutoPricingScheduler() {
  if (timer) return;
  const tick = async () => {
    try {
      const cfg = await getConfig({ fresh: true });
      const st = await readSyncState().catch(() => ({}));
      if (cfg.enabled && Date.now() - Number(st.at || 0) >= cfg.intervalMin * 60_000 - 5_000) await syncProviderNow('hourly');
    } catch (e) { console.error('[autoPricing] tick failed:', e?.message || e); }
  };
  setTimeout(tick, 20_000);                 // shortly after boot (Render wakes the service from sleep)
  timer = setInterval(tick, 5 * 60_000);    // checks every 5 min, runs when the configured interval has passed
  timer.unref?.();
}

// ───────────────────────── sales / profit ─────────────────────────
// One document per paid order (web checkout = 1 key, API order = n keys).
export async function setProviderBalance(balance) {
  const b = Number(balance);
  if (!Number.isFinite(b)) return;
  db().collection('config').doc('providerBalance').set({ balance: b, at: Date.now() }).catch(() => {});
}
export async function getProviderBalance() {
  const s = await db().collection('config').doc('providerBalance').get();
  return s.exists ? s.data() : null;
}

// providerInrTotal = what the provider really charged for this sale (from its buy reply). When known it beats the
// catalog price, so profit = price paid - provider's real INR charge * rate.
export async function recordSale({ uid, email = '', role = 'user', product, qty = 1, unitPrice, keys = [], via = 'web', orderId = null, providerInrTotal = null }) {
  try {
    const cfg = await getConfig();
    const q = Math.max(1, Number(qty) || 1);
    const price = round2(Number(unitPrice));
    const realInr = Number(providerInrTotal) > 0 ? Number(providerInrTotal) / q : NaN;
    const providerR = Number.isFinite(realInr) ? realInr : Number(product?.providerR);
    const costKnown = Number.isFinite(providerR) && providerR > 0;
    const unitCost = costKnown ? round2(providerR * cfg.rate) : (Number.isFinite(Number(product?.costNrp)) ? round2(Number(product.costNrp)) : null);
    const revenue = round2(price * q);
    const cost = unitCost === null ? null : round2(unitCost * q);
    await db().collection('sales').add({
      at: Date.now(), uid, email, role, via, orderId,
      sku: product?.sku || null, pid: String(product?.pid ?? ''), row: product?.row || product?.name || '',
      duration: apiLabel(product || {}) || product?.duration || '', qty: q,
      unitPrice: price, providerInrUnit: Number.isFinite(realInr) ? round2(realInr) : null, revenue, unitCost, cost, profit: cost === null ? null : round2(revenue - cost),
      keys: (Array.isArray(keys) ? keys : [keys]).map(String).slice(0, 100),
    });
    if (product?.autoPrice === true && product?.sku && Number.isFinite(Number(product.providerStock))) {
      const ref = db().collection('customProducts').doc(product.sku);
      ref.update({ providerStock: admin.firestore.FieldValue.increment(-q) })
        .then(() => ref.get())
        .then(async (snap) => {
          const left = Number(snap.data()?.providerStock);
          if (Number.isFinite(left) && left <= 0) await ref.set({ providerStock: 0, outOfStock: true, outOfStockMessage: 'Out of stock — check back soon.' }, { merge: true });
          invalidateCustomProductCache();   // storefront + API list show the new count straight away
        }).catch(() => {});
    }
  } catch (e) { console.error('[sales] record failed (the purchase itself is fine):', e?.message || e); }
}

export async function profitReport({ limit = 300 } = {}) {
  const cfg = await getConfig();
  const now = Date.now();
  const off = cfg.tzOffsetMin * 60_000;
  const startToday = Math.floor((now + off) / 86_400_000) * 86_400_000 - off;
  const since = Math.min(startToday, now - 24 * 3600_000);
  const snap = await db().collection('sales').where('at', '>=', since).orderBy('at', 'desc').limit(1000).get();
  const sales = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const sum = (list) => list.reduce((a, s) => {
    a.orders += 1; a.keys += s.qty || 1; a.revenue += s.revenue || 0;
    if (s.profit !== null && s.profit !== undefined) { a.profit += s.profit; a.cost += s.cost || 0; } else a.unknownCost += 1;
    return a;
  }, { orders: 0, keys: 0, revenue: 0, cost: 0, profit: 0, unknownCost: 0 });
  const fix = (o) => ({ ...o, revenue: round2(o.revenue), cost: round2(o.cost), profit: round2(o.profit) });
  const today = sales.filter((s) => s.at >= startToday);
  const last24 = sales.filter((s) => s.at >= now - 24 * 3600_000);
  return { today: fix(sum(today)), last24h: fix(sum(last24)), startToday, sales: sales.slice(0, limit), rate: cfg.rate, providerBalance: await getProviderBalance().catch(() => null) };
}

// Latest provider data we know about (live memo, else the last pasted/fetched snapshot).
export async function getKnownProviderCatalog() {
  if (providerMemo) return providerMemo.products;
  const snap = await loadProviderSnapshot();
  return snap?.products || [];
}
