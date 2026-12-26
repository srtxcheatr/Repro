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

// Deposit rules (1 Rs = 1 NRP credit):
//   USER          pays Rs X       -> gets X NRP                     ($4 = Rs 100 when 1$ = 25 NRP)
//   PRO / SUB RESELLER  pays X + 10%    -> gets X NRP                     ($4 = 100 NRP costs Rs 110, 200 NRP costs Rs 220 ...)
// The website sends `amount` (Rs paid) and, for a pro, `diamonds` (NRP that should be credited).
export const PRO_DEPOSIT_FEE_PCT = Number(process.env.PRO_DEPOSIT_FEE_PCT ?? 10) >= 0 ? Number(process.env.PRO_DEPOSIT_FEE_PCT ?? 10) : 10;
export const proPayFor = (credit) => Math.ceil(Number(credit) * (1 + PRO_DEPOSIT_FEE_PCT / 100) - 1e-9);

export function depositQuote(role, amount, diamonds) {
  amount = Number(amount);
  if (['pro_reseller','pro_admin'].includes(role) || role === 'sub_reseller') {   // a sub reseller tops up exactly like a pro (same charge)
    if (diamonds == null || diamonds === '') {                    // e.g. the Telegram deposit flow: only the Rs paid is known
      const credit = Math.floor(amount / (1 + PRO_DEPOSIT_FEE_PCT / 100) + 1e-9);
      if (!(credit > 0)) return { ok: false, error: 'Deposit amount is too small.' };
      return { ok: true, pay: amount, diamonds: credit, package: false };
    }
    const credit = Number(diamonds);
    if (!Number.isInteger(credit) || credit <= 0) return { ok: false, error: 'Choose how much credit you want to add.' };
    const pay = proPayFor(credit);
    if (amount !== pay) return { ok: false, error: `For ${credit} NRP a Pro pays Rs ${pay} (includes the ${PRO_DEPOSIT_FEE_PCT}% charge).` };
    return { ok: true, pay, diamonds: credit, package: false };
  }
  return { ok: true, pay: amount, diamonds: amount, package: false };
}
