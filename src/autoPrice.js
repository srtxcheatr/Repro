import { db } from './firebase.js';
import { invalidateCustomProductCache, invalidateMaintenanceCache } from './srt_storage_product.js';
import { getConfig, clearProviderDown } from './providerPricing.js';
import { sendNotification } from './notify.js';

const RATE = Number(process.env.INR_TO_NPR || 1.6);
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// provider INR -> NPR cost; pro +10%, reseller +50%, user = reseller x2
export function tierPrices(inr) {
  const cost = r2(inr * RATE);
  const reseller = r2(cost * 1.5);
  return { costNpr: cost, priceProReseller: r2(cost * 1.1), priceReseller: reseller, price: r2(reseller * 2) };
}

export async function syncFromProvider(sku, data) {
  try {
    const qty = Number(data.quantity) || 1;
    let inr = Number(data.unit_price ?? data.price ?? Number(data.total_price) / qty);
    let fromBalance = false;   // cost learned from the balance drop: only the COST is saved, never the store prices
    const ref0 = db().collection('customProducts').doc(sku);
    const own = await ref0.get();
    // The buy reply may carry no price. Then our cost is how much the provider balance went down with this order.
    if (!(inr > 0)) {
      const newBal = Number(data.new_balance ?? data.balance);
      const prevBal = Number((await db().collection('meta').doc('provider').get()).data()?.balance);
      if (Number.isFinite(newBal) && Number.isFinite(prevBal) && prevBal > newBal) {
        const per = r2((prevBal - newBal) / qty);
        const listed = Number(own.exists ? own.data().providerUserInr : 0);        // sanity: never more than the provider's own user price
        if (per > 0 && (!(listed > 0) || per <= listed * 1.05)) { inr = per; fromBalance = true; }
      }
    }
    // provider-synced products get their prices from the price list (src/providerPricing.js), never from the buy reply
    // what WE pay the provider for this duration (INR x rate): needed for the profit of every sale, also for provider-synced products
    if (inr > 0 && own.exists && own.data().providerSync !== true && fromBalance) {
      await ref0.set({ costNpr: r2(inr * RATE), costInr: inr }, { merge: true });
      invalidateCustomProductCache();
    }
    if (inr > 0 && own.exists && own.data().providerSync === true) {
      const rate = (await getConfig().catch(() => null))?.rate || RATE;
      await ref0.set({ costNpr: r2(inr * rate), costInr: inr }, { merge: true });
      invalidateCustomProductCache();
    }
    if (inr > 0 && !fromBalance && !(own.exists && own.data().providerSync === true)) {
      const prices = tierPrices(inr);
      const ref = ref0;
      if (own.exists) await ref.set(prices, { merge: true });
      const st = db().collection('productStatus').doc(sku);
      if ((await st.get()).data()?.price !== undefined) await st.set(prices, { merge: true });
      invalidateCustomProductCache(); invalidateMaintenanceCache();
    }
    if (Number.isFinite(Number(data.new_balance))) {
      await db().collection('meta').doc('provider').set({ balance: Number(data.new_balance), at: Date.now() });
    }
  } catch (e) { console.error('[autoPrice] sync failed', sku, e.message); }
  clearProviderDown().catch(() => {});   // a key was just bought: the provider works again
}

export async function markOutOfStock(sku) {
  try {
    const ref = db().collection('productStatus').doc(sku);
    const d = (await ref.get()).data();
    if (d?.outOfStock && !d.outOfStockUntil) return; // keep a manual out-of-stock
    const cfg = await getConfig().catch(() => null);
    const hours = Number(process.env.STOCK_RECHECK_HOURS) > 0 ? Number(process.env.STOCK_RECHECK_HOURS) : 4;   // the duration is offered again after 4 h (no supplier request)
    const alreadyOut = !!(d?.outOfStock && d.outOfStockUntil > Date.now());
    await ref.set({ outOfStock: true, outOfStockUntil: Date.now() + hours * 3600000,
      outOfStockMessage: 'Out of stock — check back soon.' }, { merge: true });
    invalidateMaintenanceCache();
    // one phone notification when the duration goes out of stock (not again for 12 h, so repeated tries do not spam)
    if (!alreadyOut && cfg?.notifyMaintenance !== false && Date.now() - Number(d?.outOfStockNotifiedAt || 0) > 12 * 3600_000) {
      const p = (await db().collection('customProducts').doc(sku).get().catch(() => null))?.data() || {};
      const label = `${p.row || p.name || sku}${p.duration ? ' — ' + p.duration : ''}`;
      await ref.set({ outOfStockNotifiedAt: Date.now() }, { merge: true });
      sendNotification({ title: 'Out of stock', message: `${label} is out of stock at this time. We check again every ${hours} hours, thanks 🙏`, type: 'announcement' }).catch(() => {});
    }
  } catch (e) { console.error('[autoPrice] out-of-stock mark failed', sku, e.message); }
}

// The supplier refused ONE product because of credits ("Insufficient credits to create this coupon"): only THIS product (all its
// durations) shows "out of stock / not available" - never the whole store. Re-checked after the check interval (4 h).
export async function markProductUnavailable(sku, product) {
  try {
    const cfg = await getConfig().catch(() => null);
    const hours = Number(process.env.STOCK_RECHECK_HOURS) > 0 ? Number(process.env.STOCK_RECHECK_HOURS) : 4;
    const pid = String(product?.pid ?? '').trim();
    const skus = new Set([sku]);
    if (pid) (await db().collection('customProducts').where('pid', '==', pid).get()).forEach((d) => skus.add(d.id));
    const until = Date.now() + hours * 3600000;
    let first = null;
    for (const id of skus) {
      const ref = db().collection('productStatus').doc(id);
      const d = (await ref.get()).data();
      if (d?.outOfStock && !d.outOfStockUntil) continue;                // keep a manual out-of-stock
      if (first === null) first = d;
      await ref.set({ outOfStock: true, outOfStockUntil: until, outOfStockMessage: 'This product is not available at this time. Check back soon.' }, { merge: true });
    }
    invalidateMaintenanceCache();
    // one phone notification (not again for 12 h)
    const ref0 = db().collection('productStatus').doc(sku);
    const d0 = (await ref0.get()).data() || {};
    const alreadyOut = !!(first && first.outOfStock && first.outOfStockUntil > Date.now());
    if (!alreadyOut && cfg?.notifyMaintenance !== false && Date.now() - Number(d0.outOfStockNotifiedAt || 0) > 12 * 3600_000) {
      await ref0.set({ outOfStockNotifiedAt: Date.now() }, { merge: true });
      const name = product?.row || product?.name || sku;
      sendNotification({ title: 'Out of stock', message: `${name} is not available at this time. We check again every ${hours} hours, thanks 🙏`, type: 'announcement' }).catch(() => {});
    }
  } catch (e) { console.error('[autoPrice] product unavailable mark failed', sku, e.message); }
}

export async function logSale({ sku, product, role, quantity = 1, total, costNpr, keys, uid = '', email = '', buyer = '', via = 'web' }) {
  try {
    const cost = costNpr > 0 ? r2(costNpr * quantity) : null;
    // who bought it (shown in the admin "Last 24h sales" list)
    if (uid && (!buyer || !email)) {
      const u = (await db().collection('users').doc(uid).get().catch(() => null))?.data();
      if (u) { buyer = buyer || u.profileName || ''; email = email || u.email || ''; }
    }
    await db().collection('sales').add({ at: Date.now(), sku, name: product.name || sku, duration: product.duration || '',
      role, quantity, total: r2(total), cost, profit: cost === null ? null : r2(total - cost), keys, uid, buyer, email, via });
  } catch (e) { console.error('[autoPrice] sale log failed', e.message); }
}

const totals = (sales) => {
  const sum = (k) => r2(sales.reduce((a, s) => a + (Number(s[k]) || 0), 0));
  return { count: sum('quantity'), revenue: sum('total'), profit: sum('profit') };
};
let allTimeMemo = null;   // { at, t }
async function allTimeTotals() {
  if (allTimeMemo && Date.now() - allTimeMemo.at < 5 * 60_000) return allTimeMemo.t;
  const snap = await db().collection('sales').select('quantity', 'total', 'profit').get();
  const t = totals(snap.docs.map((d) => d.data()));
  allTimeMemo = { at: Date.now(), t };
  return t;
}

// Old sales were saved without cost / buyer: fill them from the product (cost) and the user account (name, gmail) when the list is opened.
async function enrichSales(sales) {
  try {
    const getAll = async (col, ids) => {
      const out = new Map();
      for (let i = 0; i < ids.length; i += 250) {
        const docs = await db().getAll(...ids.slice(i, i + 250).map((id) => db().collection(col).doc(id)));
        docs.forEach((d) => d.exists && out.set(d.id, d.data()));
      }
      return out;
    };
    const skus = [...new Set(sales.filter((s) => s.cost == null && s.sku).map((s) => s.sku))];
    const uids = [...new Set(sales.filter((s) => s.uid && (!s.buyer || !s.email)).map((s) => s.uid))];
    const [prods, users] = await Promise.all([skus.length ? getAll('customProducts', skus) : new Map(), uids.length ? getAll('users', uids) : new Map()]);
    for (const s of sales) {
      if (s.cost == null) {
        const c = Number(prods.get(s.sku)?.costNpr);
        if (c > 0) { s.cost = r2(c * (Number(s.quantity) || 1)); s.profit = r2(Number(s.total) - s.cost); s.profitEstimated = true; }
      }
      const u = users.get(s.uid);
      if (u) { s.buyer = s.buyer || u.profileName || ''; s.email = s.email || u.email || ''; }
    }
  } catch (e) { console.error('[autoPrice] enrichSales failed', e?.message || e); }
}

export async function salesLast24h() {
  const now = Date.now();
  const [snap, prevSnap] = await Promise.all([
    db().collection('sales').where('at', '>=', now - 86400000).orderBy('at', 'desc').get(),
    db().collection('sales').where('at', '>=', now - 2 * 86400000).where('at', '<', now - 86400000).get(),
  ]);
  const sales = snap.docs.map((d) => d.data());
  await enrichSales(sales);
  const provider = (await db().collection('meta').doc('provider').get()).data() || null;
  return { ...totals(sales), provider, sales, previous: totals(prevSnap.docs.map((d) => d.data())), allTime: await allTimeTotals().catch(() => null) };
}
