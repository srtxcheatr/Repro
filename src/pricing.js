// New price system.
//   PRO RESELLER price   = P            (stored on the product as priceProReseller)
//   RESELLER price       = P * 2.0      when P <= 100
//                          P * 1.8      when 100 < P <= 200   (pro + 80%)
//                          P * 1.6      when P > 200          (pro + 60%)
//   SUB RESELLER price   = P + the profit % chosen by their pro (0,10,20,30,40,50)
//                          the sub pays P * (1 + pct/100); P goes to the dashboard owner, the rest to the pro.
export const SUB_PROFIT_STEPS = [0, 10, 20, 30, 40, 50];
export const SUB_CREATE_COST = 800;      // 💎 a pro pays to create one sub reseller
export const SUB_MIN_TRANSFER = 100;     // 💎 minimum pro -> sub transfer
export const PRO_ID_COST = 800;          // 💎 a user / reseller pays to buy a PRO RESELLER login
export const MAX_TRANSFER = 100000;

export const r2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;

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

// returns the percent as a number when it is one of the allowed steps, else null
export function cleanProfitPercent(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return SUB_PROFIT_STEPS.includes(n) ? n : null;
}

export function subSplit(proPrice, pct) {
  const base = r2(proPrice);
  const price = r2(base * (1 + pct / 100));
  return { base, price, profit: r2(price - base) };
}
