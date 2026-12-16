import { db } from './firebase.js';
import { invalidateCustomProductCache, invalidateMaintenanceCache } from './srt_storage_product.js';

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
    const inr = Number(data.unit_price ?? data.price ?? Number(data.total_price) / qty);
    const ref0 = db().collection('customProducts').doc(sku);
    const own = await ref0.get();
    // provider-synced products get their prices from the price list (src/providerPricing.js), never from the buy reply
    if (inr > 0 && !(own.exists && own.data().providerSync === true)) {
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
}

export async function markOutOfStock(sku) {
  try {
    const ref = db().collection('productStatus').doc(sku);
    const d = (await ref.get()).data();
    if (d?.outOfStock && !d.outOfStockUntil) return; // keep a manual out-of-stock
    await ref.set({ outOfStock: true, outOfStockUntil: Date.now() + 3600000,
      outOfStockMessage: 'Out of stock — check back soon.' }, { merge: true });
    invalidateMaintenanceCache();
  } catch (e) { console.error('[autoPrice] out-of-stock mark failed', sku, e.message); }
}

export async function logSale({ sku, product, role, quantity = 1, total, costNpr, keys }) {
  try {
    const cost = costNpr > 0 ? r2(costNpr * quantity) : null;
    await db().collection('sales').add({ at: Date.now(), sku, name: product.name || sku, duration: product.duration || '',
      role, quantity, total: r2(total), cost, profit: cost === null ? null : r2(total - cost), keys });
  } catch (e) { console.error('[autoPrice] sale log failed', e.message); }
}

export async function salesLast24h() {
  const snap = await db().collection('sales').where('at', '>=', Date.now() - 86400000).orderBy('at', 'desc').get();
  const sales = snap.docs.map((d) => d.data());
  const sum = (k) => r2(sales.reduce((a, s) => a + (Number(s[k]) || 0), 0));
  const provider = (await db().collection('meta').doc('provider').get()).data() || null;
  return { count: sum('quantity'), revenue: sum('total'), profit: sum('profit'), provider, sales };
}
