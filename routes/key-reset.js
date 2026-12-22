// src by SRT X CHEATS. Copy right SRT X CHEATS
// KEY RESET: a logged-in customer resets the device of a key THEY bought (supplier API reset_key / check_key).
import express from 'express';
import { asyncHandler } from '../src/asyncHandler.js';
import { db, requireFirebaseUid, userCors } from '../src/firebase.js';
import { rateLimit } from '../src/security.js';
import { getUserDoc } from '../src/userCache.js';
import { callReset, getProviders, suggestProvider, learnedMap, learnedFor, learn, dailyCap, usedToday, reserve, refund, ownedKeys, maskKey, cleanDetails } from '../src/keyReset.js';

const router = express.Router();
router.use(userCors);
router.use(requireFirebaseUid);
router.use(rateLimit({ windowMs: 60_000, max: 20, name: 'key-reset' }));

const KEY_RE = /^[A-Za-z0-9_\-:.]{6,120}$/;
const shortMsg = (m) => String(m || '').replace(/\s+/g, ' ').trim().slice(0, 160);

async function loadUser(uid) {
  const snap = await getUserDoc(uid);
  return snap && snap.exists ? snap.data : {};
}
// The key must be in this account's purchases. Re-read from the database when the cached copy does not have it yet.
async function ownsKey(uid, userData, key) {
  if (ownedKeys(userData).some((k) => k.key === key)) return true;
  const fresh = await db().collection('users').doc(uid).get();
  return fresh.exists && ownedKeys(fresh.data()).some((k) => k.key === key);
}
function parseBody(req) {
  const key = String(req.body?.key || '').trim();
  const providerId = Number(req.body?.providerId);
  if (!KEY_RE.test(key)) return { error: 'Enter a valid key.' };
  if (!Number.isInteger(providerId) || providerId < 1) return { error: 'Choose the hack of this key.' };
  return { key, providerId };
}

// my keys + hack list + suggested hack per key + resets left today
router.get('/keys', asyncHandler(async (req, res) => {
  const u = await loadUser(req.uid);
  if (u.ban || u.banned) return res.status(403).json({ success: false, error: 'Account blocked.' });
  const [providers, map] = await Promise.all([getProviders(), learnedMap()]);
  const seen = new Set();
  const keys = ownedKeys(u).reverse().filter((k) => (seen.has(k.key) ? false : seen.add(k.key))).slice(0, 200).map((k) => ({
    ...k, suggested: learnedFor(map, k.row) || suggestProvider(k.row || k.name, providers),
  }));
  const cap = dailyCap(u.role || 'user');
  res.json({ success: true, providers, keys, cap, used: await usedToday(req.uid) });
}));

// free check of one key
router.post('/check', asyncHandler(async (req, res) => {
  const p = parseBody(req);
  if (p.error) return res.status(400).json({ success: false, error: p.error });
  const u = await loadUser(req.uid);
  if (u.ban || u.banned) return res.status(403).json({ success: false, error: 'Account blocked.' });
  if (!(await ownsKey(req.uid, u, p.key))) return res.status(403).json({ success: false, error: 'This key was not bought on your account.' });
  let r;
  try { r = await callReset({ action: 'check_key', provider_id: String(p.providerId), key: p.key }); }
  catch (e) { return res.status(502).json({ success: false, error: shortMsg(e.message) }); }
  if (r.status !== 'success') return res.status(400).json({ success: false, error: shortMsg(r.msg) || 'Key not found for this hack.' });
  res.json({ success: true, hack: shortMsg(r.hack), details: cleanDetails(r.details), panel: cleanDetails(r.panel_info), resetsToday: Number(r.key_resets_today) || 0 });
}));

// reset the device of one key
router.post('/reset', asyncHandler(async (req, res) => {
  const p = parseBody(req);
  if (p.error) return res.status(400).json({ success: false, error: p.error });
  const u = await loadUser(req.uid);
  if (u.ban || u.banned) return res.status(403).json({ success: false, error: 'Account blocked.' });
  const owned = ownedKeys(u).find((k) => k.key === p.key);
  if (!owned && !(await ownsKey(req.uid, u, p.key))) return res.status(403).json({ success: false, error: 'This key was not bought on your account.' });

  const cap = dailyCap(u.role || 'user');
  if (!(await reserve(req.uid, cap))) return res.status(429).json({ success: false, error: `You used all ${cap} resets for today. Try again tomorrow.` });

  let r, ok = false, msg = '';
  try {
    r = await callReset({ action: 'reset_key', provider_id: String(p.providerId), key: p.key });
    ok = r.status === 'success';
    msg = shortMsg(r.msg);
  } catch (e) { msg = shortMsg(e.message); }
  db().collection('keyResetLogs').add({ uid: req.uid, email: u.email || '', role: u.role || 'user', key: maskKey(p.key), providerId: p.providerId, ok, msg, at: Date.now() }).catch(() => {});
  if (!ok) {
    await refund(req.uid);                                    // a failed reset does not use up the allowance
    const limit = /limit/i.test(msg);
    return res.status(limit ? 429 : 400).json({ success: false, error: limit ? 'Reset limit reached for today. Try again tomorrow.' : (msg || 'Reset failed.') });
  }
  if (owned && owned.row) learn(owned.row, p.providerId);       // next time this product is pre-selected
  res.json({ success: true, msg: msg || 'Device reset successfully', left: Math.max(0, cap - await usedToday(req.uid)) });
}));

export default router;
