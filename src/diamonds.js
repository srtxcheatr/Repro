// src by SRT X CHEATS. Copy right SRT X CHEATS
// DIAMOND currency (replaces the old "NRP" balance): 1 NRP = 1 diamond, so every old balance, price and
// history number stays exactly the same - only the unit changed.
//
// Add-diamond lists:
//   USER / RESELLER  -> the old list: any amount, 1 diamond per 1 Rs paid.
//   PRO RESELLER     -> fixed packages below: pay `pay` Rs, receive `diamonds` diamonds.
//                       (edit PRO_PACKAGES or set the env var PRO_DIAMOND_PACKAGES="500:570,1000:1100,2000:2150")
export const CURRENCY = 'diamond';
export const DIAMOND = '💎';

function parsePackages(raw) {
  const list = String(raw || '').split(',').map((x) => x.trim().split(':').map(Number))
    .filter(([d, p]) => Number.isInteger(d) && Number.isInteger(p) && d > 0 && p > 0)
    .map(([diamonds, pay]) => ({ diamonds, pay }));
  return list.length ? list : null;
}
export const PRO_PACKAGES = parsePackages(process.env.PRO_DIAMOND_PACKAGES) || [
  { diamonds: 500, pay: 570 },
  { diamonds: 1000, pay: 1100 },
  { diamonds: 2000, pay: 2150 },
];

export const fmtDiamonds = (n) => `${DIAMOND} ${Number(n || 0).toLocaleString('en-US')}`;
export const fmtRs = (n) => `Rs ${Number(n || 0).toLocaleString('en-US')}`;

// What a deposit of `amount` Rs is worth for this role. `diamonds` (optional) must match the chosen package.
export function depositQuote(role, amount, diamonds) {
  amount = Number(amount);
  if (role === 'pro_reseller') {
    const p = PRO_PACKAGES.find((x) => x.pay === amount && (diamonds == null || diamonds === '' || Number(diamonds) === x.diamonds));
    if (!p) return { ok: false, error: 'Please choose one of the Pro diamond packages: ' + PRO_PACKAGES.map((x) => `${x.diamonds} diamonds = Rs ${x.pay}`).join(', ') + '.' };
    return { ok: true, pay: p.pay, diamonds: p.diamonds, package: true };
  }
  return { ok: true, pay: amount, diamonds: amount, package: false };
}
