// PROVIDER PRODUCT SYNC (action = "price_list")
//
// Pulls the whole product list from the reseller API every 4 hours and writes it into the store automatically:
// product id, name, duration, device type, status, image, video, prices. No admin work needed.
//
//   USER price (NRP)  = price_user_inr * rate                    50 * 1.6          = 80.00
//   PRO  price (NRP)  = price_pro_inr  * rate * (1 + proTax%)    20 * 1.6 + 10%    = 35.20
//
// The provider's reseller price is NOT used. Prices are stored in NRP like everything else in the store.
import admin from 'firebase-admin';
import { db } from './firebase.js';
import { invalidateCustomProductCache, invalidateMaintenanceCache } from './srt_storage_product.js';
import { normDuration } from './apiMatch.js';

export const SYNC_INTERVAL_MS = Math.max(15, Number(process.env.PRICE_SYNC_MINUTES) || 240) * 60_000;   // 4 hours
export const INR_TO_NRP = Number(process.env.INR_TO_NPR) > 0 ? Number(process.env.INR_TO_NPR) : 1.6;
export const PRO_TAX_PCT = Number(process.env.PRO_TAX_PCT) >= 0 && process.env.PRO_TAX_PCT !== undefined && process.env.PRO_TAX_PCT !== ''
  ? Number(process.env.PRO_TAX_PCT) : 10;

const STATE_DOC = ['config', 'priceSync'];
const PROVIDER_URL = () => process.env.RESELLER_ENDPOINT || 'https://bantibhaiya.to/api/reseller_v1.php';
const VALID_TAGS = ['NONROOT', 'ROOT', 'IOS', 'PC'];

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// ───────────────────────── pricing ─────────────────────────
export const userNrp = (inr) => round2(Number(inr) * INR_TO_NRP);
export const proNrp = (inr) => round2(Number(inr) * INR_TO_NRP * (1 + PRO_TAX_PCT / 100));

// ───────────────────────── helpers ─────────────────────────
const num = (v) => {
  if (v === null || v === undefined || v === '') return NaN;
  const n = Number(String(v).replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) ? n : NaN;
};
const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const slug = (s) => normDuration(s).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'x';
const httpsUrl = (v) => { const s = str(v); return /^https?:\/\//i.test(s) ? s.slice(0, 600) : ''; };

// device_type text from the provider -> store tags (ROOT / NONROOT / IOS / PC). "Root + Nonroot" gives both.
export function tagsFromDevice(deviceType, name = '') {
  const t = `${deviceType || ''}`.toLowerCase();
  const out = new Set();
  const hasNon = /non[\s_-]*root/.test(t);
  const hasRoot = /(^|[^a-z])root/.test(t.replace(/non[\s_-]*root/g, ''));
  if (hasNon) out.add('NONROOT');
  if (hasRoot) out.add('ROOT');
  if (/\bios\b|iphone|ipad|apple/.test(t)) out.add('IOS');
  if (/\bpc\b|windows|desktop|computer/.test(t)) out.add('PC');
  if (/both|all|android/.test(t) && !out.size) { out.add('ROOT'); out.add('NONROOT'); }
  if (!out.size) {
    const n = String(name).toLowerCase();
    if (/non[\s_-]*root/.test(n)) out.add('NONROOT');
    else if (/\broot\b/.test(n)) out.add('ROOT');
    else if (/\bios\b/.test(n)) out.add('IOS');
    else if (/\bpc\b/.test(n)) out.add('PC');
    else out.add('NONROOT');
  }
  return VALID_TAGS.filter((x) => out.has(x));
}

const isActive = (p) => {
  const s = str(p.status).toLowerCase();
  return !s || s === 'active' || s === 'available' || s === '1' || s === 'on' || s === 'live';
};
const inMaintenance = (p) => p.maintenance === 1 || p.maintenance === true || String(p.maintenance) === '1'
  || String(p.maintenance).toLowerCase() === 'true' || /maint/i.test(str(p.status));

// ───────────────────────── provider call ─────────────────────────
export async function fetchPriceList() {
  const API_KEY = process.env.RESELLER_API_KEY;
  const MASTER_KEY = process.env.RESELLER_MASTER_KEY;
  if (!API_KEY) throw new Error('RESELLER_API_KEY missing');
  if (!MASTER_KEY) throw new Error('RESELLER_MASTER_KEY missing');

  const res = await fetch(PROVIDER_URL(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'x-master-key': MASTER_KEY,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    },
    body: new URLSearchParams({ api_key: API_KEY, action: 'price_list' }).toString(),
    signal: AbortSignal.timeout(30_000),
    redirect: 'follow',
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Provider HTTP ${res.status}`);
  let json;
  try { json = JSON.parse(text); } catch (_) { throw new Error('Provider returned a non-JSON reply'); }
  if (json.status !== 'success' || !Array.isArray(json.products)) {
    throw new Error(`Provider error: ${str(json.message || json.error || 'unexpected reply').slice(0, 150)}`);
  }
  return json.products;
}

// Provider product -> flat list of { pid, name, label, priceUserInr, priceProInr, ... } (one row per duration).
export function flattenProducts(products) {
  const rows = [];
  for (const p of products) {
    const pid = str(p.product_id ?? p.pid ?? p.id);
    const name = str(p.name);
    if (!pid || !name || !Array.isArray(p.durations)) continue;
    const tags = tagsFromDevice(p.device_type, name);
    const image = httpsUrl(p.image);
    const video = httpsUrl(p.video_file) || httpsUrl(p.video_link) || httpsUrl(p.links?.video_link);
    const link = httpsUrl(p.links?.link) || httpsUrl(p.link);
    for (const d of p.durations) {
      const label = str(d.duration);
      const uInr = num(d.price_user);
      const pInr = num(d.price_pro_inr);
      if (!label || !(uInr > 0)) continue;
      rows.push({
        pid, name, label, tags, image, video, link,
        deviceType: str(p.device_type), game: str(p.game_name),
        active: isActive(p), maintenance: inMaintenance(p),
        priceUserInr: uInr, priceProInr: pInr > 0 ? pInr : null,
      });
    }
  }
  return rows;
}

// ───────────────────────── sync ─────────────────────────
let running = null;

export async function readSyncState() {
  const s = await db().collection(STATE_DOC[0]).doc(STATE_DOC[1]).get();
  return s.exists ? s.data() : {};
}

async function doSync(reason) {
  const startedAt = Date.now();
  const result = { at: startedAt, reason, ok: false, created: 0, updated: 0, priceChanges: 0, hidden: 0, products: 0, error: null };
  try {
    const rows = flattenProducts(await fetchPriceList());
    result.products = new Set(rows.map((r) => r.pid)).size;
    // never touch the store because of an empty / broken list
    if (!rows.length) throw new Error('Provider list had no usable products - nothing changed');

    const [snap, statusSnap] = await Promise.all([
      db().collection('customProducts').get(),
      db().collection('productStatus').get(),
    ]);
    const existing = new Map();                 // `${pid}|${normDuration}` -> { ref, data }
    snap.forEach((d) => {
      const x = d.data();
      if (x.stockMode === true) return;         // manual-stock products are never API products
      const key = `${str(x.pid)}|${normDuration(x.apiDuration || x.duration)}`;
      if (!existing.has(key)) existing.set(key, { id: d.id, data: x });
    });
    const status = new Map();
    statusSnap.forEach((d) => status.set(d.id, d.data()));

    let batch = db().batch(); let n = 0;
    const flush = async () => { if (n) { await batch.commit(); batch = db().batch(); n = 0; } };
    const queue = async (ref, data, opts) => { opts ? batch.set(ref, data, opts) : batch.set(ref, data); if (++n >= 400) await flush(); };
    const FieldValue = admin.firestore.FieldValue;
    const seen = new Set();

    for (const r of rows) {
      const key = `${r.pid}|${normDuration(r.label)}`;
      seen.add(key);
      const price = userNrp(r.priceUserInr);
      const priceProReseller = r.priceProInr ? proNrp(r.priceProInr) : price;
      const hit = existing.get(key);
      const sku = hit?.id || `api_${r.pid}_${slug(r.label)}`;
      const ref = db().collection('customProducts').doc(sku);
      const prev = hit?.data || null;
      const ownedBySync = !prev || prev.apiCreated === true;     // adopted manual products keep their own image / link / tags

      const data = {
        pid: r.pid, row: r.name, name: `${r.name} ${r.label}`, duration: r.label, apiDuration: r.label,
        price, priceReseller: price, priceProReseller,
        apiPriced: true, providerUserInr: r.priceUserInr, providerProInr: r.priceProInr,
        deviceType: r.deviceType, providerStatus: r.active ? 'active' : 'inactive', providerSyncAt: startedAt,
      };
      if (!prev) { data.apiCreated = true; data.createdAt = startedAt; }
      if (ownedBySync || !prev.image) { if (r.image) data.image = r.image; }
      if (ownedBySync || !prev.tags?.length) data.tags = r.tags;
      if (ownedBySync || !prev.downloadLink) { if (r.link) data.downloadLink = r.link; }
      data.videoFile = r.video || '';
      data.gameName = r.game || '';
      if (!prev && !data.image) data.image = '';

      if (!prev) result.created++; else result.updated++;
      if (!prev || prev.price !== price || prev.priceProReseller !== priceProReseller) result.priceChanges++;
      await queue(ref, data, { merge: true });

      // status: maintenance / inactive from the provider. Only touches status docs this sync created itself,
      // so a manual maintenance / out-of-stock set by the admin is never overwritten.
      const st = status.get(sku);
      const wantBlock = r.maintenance || !r.active;
      const sref = db().collection('productStatus').doc(sku);
      if (wantBlock && (!st || st.apiManaged)) {
        await queue(sref, r.maintenance
          ? { maintenance: true, maintenanceMessage: 'This product is under maintenance. Please check back soon.', apiManaged: true, updatedAt: startedAt }
          : { outOfStock: true, outOfStockMessage: 'Out of stock — check back soon.', apiManaged: true, updatedAt: startedAt });
        if (!st?.apiManaged) result.hidden++;
      } else if (!wantBlock && st?.apiManaged) {
        await queue(sref, { maintenance: FieldValue.delete(), maintenanceMessage: FieldValue.delete(), outOfStock: FieldValue.delete(),
          outOfStockMessage: FieldValue.delete(), outOfStockUntil: FieldValue.delete(), apiManaged: FieldValue.delete(), updatedAt: startedAt }, { merge: true });
      }
    }

    // durations created by an earlier sync that the provider no longer lists -> out of stock until they come back
    for (const [key, hit] of existing) {
      if (seen.has(key) || hit.data.apiCreated !== true) continue;
      const st = status.get(hit.id);
      if (st && !st.apiManaged) continue;
      await queue(db().collection('productStatus').doc(hit.id),
        { outOfStock: true, outOfStockMessage: 'Out of stock — check back soon.', apiManaged: true, updatedAt: startedAt });
      result.hidden++;
    }

    await flush();
    invalidateCustomProductCache();
    invalidateMaintenanceCache();
    result.ok = true;
    return result;
  } catch (e) {
    result.error = String(e?.message || e).slice(0, 300);
    console.error('[priceSync] failed:', result.error);
    return result;
  } finally {
    result.ms = Date.now() - startedAt;
    db().collection(STATE_DOC[0]).doc(STATE_DOC[1]).set(result).catch(() => {});
    if (result.ok) console.log(`[priceSync] ok: ${result.products} products, ${result.created} new, ${result.updated} updated, ${result.priceChanges} price changes, ${result.ms}ms`);
  }
}

export function syncNow(reason = 'manual') {
  if (!running) running = doSync(reason).finally(() => { running = null; });
  return running;
}

// Checks every 5 minutes and syncs when the last successful run is older than 4 hours
// (also right after boot, because Render wakes the service from sleep).
let timer = null;
export function startPriceSyncScheduler() {
  if (timer) return;
  const tick = async () => {
    try {
      const st = await readSyncState().catch(() => ({}));
      // last run ok -> wait the full 4 hours; last run failed -> retry after 15 minutes
      const wait = st.ok ? SYNC_INTERVAL_MS : 15 * 60_000;
      const due = Date.now() - Number(st.at || 0) >= wait - 5_000;
      if (due) await syncNow('scheduled');
    } catch (e) { console.error('[priceSync] tick failed:', e?.message || e); }
  };
  setTimeout(tick, 15_000);
  timer = setInterval(tick, 5 * 60_000);
  timer.unref?.();
}

// Admin view: everything the sync created / adopted, one row per duration.
export async function listApiProducts() {
  const snap = await db().collection('customProducts').where('apiPriced', '==', true).get();
  const st = new Map();
  (await db().collection('productStatus').get()).forEach((d) => st.set(d.id, d.data()));
  const items = [];
  snap.forEach((d) => {
    const x = d.data(); const s = st.get(d.id) || {};
    items.push({
      sku: d.id, pid: x.pid, row: x.row, duration: x.duration, tags: x.tags || [], deviceType: x.deviceType || '',
      image: x.image || '', videoFile: x.videoFile || '', providerStatus: x.providerStatus || '',
      providerUserInr: x.providerUserInr ?? null, providerProInr: x.providerProInr ?? null,
      price: x.price, priceProReseller: x.priceProReseller,
      maintenance: !!s.maintenance, outOfStock: !!s.outOfStock,
    });
  });
  items.sort((a, b) => String(a.row).localeCompare(String(b.row)) || String(a.pid).localeCompare(String(b.pid)));
  return items;
}
