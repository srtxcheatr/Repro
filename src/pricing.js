// New price system.
//   PRO RESELLER price   = P            (stored on the product as priceProReseller)
//   RESELLER price       = P * 2.0      when P <= 100
//                          P * 1.8      when 100 < P <= 200   (pro + 80%)
//                          P * 1.6      when P > 200          (pro + 60%)
//   SUB RESELLER price   = P + the profit % chosen by their pro (10 ... 100, any whole number, changeable any time)
//                          the sub pays P * (1 + pct/100); P goes to the dashboard owner, the rest to the pro.
export const SUB_PROFIT_STEPS = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];   // quick buttons in the panel
export const SUB_PROFIT_MIN = 10;
export const SUB_PROFIT_MAX = 100;
export const SUB_CREATE_COST = 500;      // 💎 a pro pays to create one sub reseller
export const SUB_MIN_TRANSFER = 10;     // 💎 minimum pro -> sub transfer
export const PRO_ID_COST = 500;          // 💎 a user / reseller pays to buy a PRO RESELLER login
export const MAX_TRANSFER = 100000;

export const r2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;

// There is no reseller mode any more: everybody who is not a pro pays the USER price = PRO price x 3
// (example: pro 5 -> user 15).
export const USER_PRICE_MULT = 3;
export const userFromPro = (pro) => { const p = Number(pro); return p > 0 ? r2(p * USER_PRICE_MULT) : p; };

export const RESELLER_TIERS = [
  { upTo: 100, mult: 2.0 },
  { upTo: 200, mult: 1.8 },
  { upTo: Infinity, mult: 1.6 },
];

export function resellerFromPro(pro) {
  const p = Number(pro);
  if (!(p > 0)) return p;
  const tier = RESELLER_TIERS.find((t) => p <= t.upTo);
  return r2(p * tier.mult);
}

// price math: any whole percent 0..100 (older sub resellers can still have 0). Returns null when it is not a valid percent.
export function cleanProfitPercent(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= SUB_PROFIT_MAX ? n : null;
}
// what a PRO may SET for a sub reseller: a whole number from 10 to 100
export function cleanSetPercent(v) {
  const n = cleanProfitPercent(v);
  return n != null && n >= SUB_PROFIT_MIN ? n : null;
}

export function subSplit(proPrice, pct) {
  const base = r2(proPrice);
  const price = r2(base * (1 + pct / 100));
  return { base, price, profit: r2(price - base) };
}
