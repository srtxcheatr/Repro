// src by SRT X CHEATS. Copy right SRT X CHEATS
// Unlock rules (checked on every deposit, per SINGLE deposit — small top-ups of 100/200 are never added together):
//   RESELLER      = one deposit of Rs 2000 or more
//   PRO RESELLER  = 8+ keys bought AND one NEW deposit of Rs 3500 or more (keys needed: PRO_RESELLER_MIN_KEYS, default 8)
const envNum = (v, d) => (Number(v) > 0 ? Number(v) : d);
export const RESELLER_MIN_DEPOSIT = envNum(process.env.RESELLER_MIN_DEPOSIT, 2000);
export const PRO_MIN_DEPOSIT = envNum(process.env.PRO_RESELLER_MIN_DEPOSIT, 3500);
export const RESELLER_MIN_KEYS = Number(process.env.RESELLER_MIN_KEYS) > 0 ? Number(process.env.RESELLER_MIN_KEYS) : 0;   // optional keys needed for Reseller (default none)
export const PRO_MIN_KEYS = envNum(process.env.PRO_RESELLER_MIN_KEYS, 8);

export const ROLES = ['user', 'reseller', 'pro_reseller', 'pro_admin'];   // roles an admin can pick; 'sub_reseller' is only created by a pro
export const ROLE_LABEL = { user: 'USER', reseller: 'USER', pro_reseller: 'PRO RESELLER', pro_admin: 'PRO ADMIN', sub_reseller: 'SUB RESELLER' };
// Pro can still unlock by deposit (10+ keys + one 3500 deposit). Set PRO_AUTO_UNLOCK=0 to turn that off
// (pro is then only available through the 800-diamond PRO ID or an admin-created account).
export const PRO_AUTO_UNLOCK = String(process.env.PRO_AUTO_UNLOCK ?? '0') === '1';   // default OFF: Pro is paid (PRO ID) or set by admin
// src by SRT X CHEATS. Copy right SRT X CHEATS

// RESELLER mode is back: reseller + pro reseller are the "reseller tier" (API, referral, panel link ...)
export const isResellerTier = (role) => role === 'reseller' || ['pro_reseller','pro_admin'].includes(role);
export const effectiveRole = (role) => (role || 'user');

export function normalizeRole(input) {
  const t = String(input || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (t === 'proadmin') return 'pro_admin';
  if (t === 'user' || t === 'u') return 'user';
  if (t === 'reseller' || t === 'r') return 'reseller';
  if (t === 'proreseller' || t === 'pro' || t === 'p') return 'pro_reseller';
  return null;
}
// src by SRT X CHEATS. Copy right SRT X CHEATS

export function depositUpdate(data, amount, balanceAfter, nowIso = new Date().toISOString()) {
  const none = { fields: {}, log: [], activated: false, resellerActivated: false };
  const amt = Number(amount);
  if (!(amt > 0)) return none;
  const role = (data && data.role) || 'user';
  if (['pro_reseller','pro_admin'].includes(role) || role === 'sub_reseller') return none;
  const keys = Number((data && data.totalKeysBought) || 0);
// src by SRT X CHEATS. Copy right SRT X CHEATS

  // PRO RESELLER: PRO_MIN_KEYS+ keys AND this one deposit is 3500+ (a user or a reseller can jump straight to it)
  if (PRO_AUTO_UNLOCK && amt >= PRO_MIN_DEPOSIT && keys >= PRO_MIN_KEYS) {
    const pr = (data && data.proReseller) || {};
    return {
      activated: true, resellerActivated: false,
      fields: { role: 'pro_reseller', proReseller: { ...pr, status: 'active', activatedAt: nowIso, depositSinceApproval: amt, requiredDeposit: PRO_MIN_DEPOSIT, manual: false } },
      log: [{ delta: 0, note: `Pro Reseller UNLOCKED — single deposit 💎 ${amt} (needed ${PRO_MIN_DEPOSIT}) + ${keys} keys (needed ${PRO_MIN_KEYS})`, resultingBalance: balanceAfter, at: nowIso }],
    };
  }
  // RESELLER: one single deposit of 2000+ (a plain user only; small top-ups are never added together)
  if (role === 'user' && amt >= RESELLER_MIN_DEPOSIT && keys >= RESELLER_MIN_KEYS) {
    return {
      activated: false, resellerActivated: true,
      fields: { role: 'reseller', resellerUnlockedAt: nowIso },
      log: [{ delta: 0, note: `Reseller UNLOCKED — single deposit 💎 ${amt} (needed ${RESELLER_MIN_DEPOSIT})`, resultingBalance: balanceAfter, at: nowIso }],
    };
  }
  return none;
}

export function roleChangeUpdate(data, role, by, nowIso = new Date().toISOString()) {
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const pr = (data && data.proReseller) || {};
  const fields = { role };
  if (['pro_reseller','pro_admin'].includes(role)) {
    fields.proReseller = { ...pr, status: 'active', activatedAt: nowIso, manual: true };
  } else if (['active', 'approved', 'pending'].includes(pr.status)) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    fields.proReseller = { ...pr, status: 'none', revokedAt: nowIso };
  }
  const log = [{ delta: 0, note: `Role changed to "${role}" (by ${by})`, resultingBalance: Number((data && data.balance) || 0), at: nowIso }];
  return { fields, log };
}
// src by SRT X CHEATS. Copy right SRT X CHEATS

export function proPublicState(data) {
  const pr = (data && data.proReseller) || {};
  const role = (data && data.role) || 'user';
  return {
    status: ['pro_reseller','pro_admin'].includes(role) ? 'active' : 'none',
    required: PRO_MIN_DEPOSIT,
    deposited: Number(pr.depositSinceApproval || 0),
    keys: Number((data && data.totalKeysBought) || 0),
    minKeys: PRO_MIN_KEYS,
    resellerRequired: RESELLER_MIN_DEPOSIT,
    stamp: String(pr.activatedAt || ''),
  };
}

// Becoming reseller / pro leaves the referrer's list (cashback stops). Returns the user-doc fields to merge.
export function releaseReferralFields(data) {
  const by = data && data.referredBy;
  return by ? { referredBy: '', referredByFormer: String(by) } : {};
}
