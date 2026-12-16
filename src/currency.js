// $ CREDIT SYSTEM. Balances and product prices stay stored in NRP (so nothing old breaks); the admin sets how many NRP
// make 1 dollar and every user screen shows balance / prices in $ automatically:  $ = NRP / nrpPerUsd.
//   1$ = 25 NRP  ->  100 NRP = $4.00
import { db } from './firebase.js';

export const DEFAULT_NRP_PER_USD = 25;
let memo = { nrpPerUsd: DEFAULT_NRP_PER_USD, at: 0 };

export const cleanRate = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0.01 && n <= 100000 ? Math.round(n * 10000) / 10000 : null; };

export async function getNrpPerUsd({ fresh = false } = {}) {
  if (!fresh && memo.at && Date.now() - memo.at < 30_000) return memo.nrpPerUsd;
  try {
    const s = await db().collection('config').doc('currency').get();
    memo = { nrpPerUsd: cleanRate(s.exists && s.data().nrpPerUsd) || DEFAULT_NRP_PER_USD, at: Date.now() };
  } catch (e) { console.error('[currency] read failed:', e?.message || e); memo.at = Date.now(); }
  return memo.nrpPerUsd;
}
export const nrpPerUsdSync = () => memo.nrpPerUsd;

export async function setNrpPerUsd(v, by = 'admin') {
  const r = cleanRate(v);
  if (!r) throw new Error('Rate must be a number between 0.01 and 100000 (NRP per $1).');
  await db().collection('config').doc('currency').set({ nrpPerUsd: r, updatedAt: Date.now(), by }, { merge: true });
  memo = { nrpPerUsd: r, at: Date.now() };
  return r;
}

export const toUsd = (nrp, rate = memo.nrpPerUsd) => Math.round((Number(nrp || 0) / rate + Number.EPSILON) * 100) / 100;
export const fmtUsd = (nrp, rate = memo.nrpPerUsd) => `$${toUsd(nrp, rate).toFixed(2)}`;
export const fmtNrp = (n) => `${Number(n || 0).toLocaleString('en-US')} NRP`;
// "100 NRP ($4.00)" for admin / telegram text
export const fmtBoth = (nrp, rate = memo.nrpPerUsd) => `${fmtNrp(nrp)} (${fmtUsd(nrp, rate)})`;
