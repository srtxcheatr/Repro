// src by SRT X CHEATS. Copy right SRT X CHEATS
// KEY RESET (device reset) through the supplier's reseller API: actions reset_providers, reset_status, check_key, reset_key.
// Same api_key / x-master-key as the Keys API; the endpoint is different (RESET_ENDPOINT, default adminpanels.to).
import crypto from 'node:crypto';
import { db } from './firebase.js';
import { providerFetch } from './providerUrl.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// Hack list as the supplier shows it (used only when the live list cannot be read)
export const FALLBACK_PROVIDERS = [
  { id: 1, name: 'ELITE HAXX FF ROOT' }, { id: 2, name: 'HAXX-CKER PRO FF ANDROID' }, { id: 3, name: 'REZZX MODS ALL DEVICE FF' },
  { id: 4, name: 'SILENT CHEAT FF ROOT' }, { id: 5, name: 'HEX BLADE FF ROOT' }, { id: 6, name: 'FLUORITE IPA DUPLICATE FF IOS' },
  { id: 7, name: 'MIGUL KING IPHONE IOS FF' }, { id: 8, name: 'FLASH IOS IPHONE FF' },
];

export async function callReset(params, timeoutMs = 40000) {
  const API_KEY = process.env.RESELLER_API_KEY;
  const MASTER_KEY = process.env.RESELLER_MASTER_KEY;
  if (!API_KEY || !MASTER_KEY) throw new Error('Key reset is not configured');
  const res = await providerFetch({
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'x-master-key': MASTER_KEY, 'User-Agent': UA },
    body: new URLSearchParams({ api_key: API_KEY, ...params }).toString(),
  }, { readOnly: params.action !== 'reset_key', timeoutMs });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* not JSON */ }
  if (!json || typeof json !== 'object') throw new Error(res.status >= 500 ? 'The reset server is busy, try again soon' : 'The reset server sent an unexpected answer');
  return json;
}

// reset_providers answer: array or map of hacks, in whatever naming the supplier uses
export function extractProviders(json) {
  const out = new Map();
  const add = (id, name) => { id = Number(id); name = String(name ?? '').trim(); if (Number.isInteger(id) && id > 0 && name) out.set(id, { id, name: name.slice(0, 80) }); };
  const src = ['providers', 'hacks', 'hack_list', 'list', 'data', 'result'].map((k) => json?.[k]).find((v) => v && typeof v === 'object') || json;
  if (Array.isArray(src)) {
    for (const it of src) if (it && typeof it === 'object') add(it.id ?? it.provider_id ?? it.hack_id, it.name ?? it.hack ?? it.title ?? it.hack_name);
  } else if (src && typeof src === 'object') {
    for (const [k, v] of Object.entries(src)) {
      if (typeof v === 'string') add(k, v);
      else if (v && typeof v === 'object') add(v.id ?? v.provider_id ?? v.hack_id ?? k, v.name ?? v.hack ?? v.title ?? v.hack_name);
    }
  }
  return [...out.values()].sort((a, b) => a.id - b.id);
}

let provMemo = null;       // last good list
let provFailAt = 0;       // last failed read
export async function getProviders() {
  if (provMemo && Date.now() - provMemo.at < 12 * 3600_000) return provMemo.list;            // the hack list rarely changes: read it twice a day at most
  if (provFailAt && Date.now() - provFailAt < 30 * 60_000) return provMemo ? provMemo.list : FALLBACK_PROVIDERS;
  try {
    const list = extractProviders(await callReset({ action: 'reset_providers' }, 20000));
    if (list.length) { provMemo = { at: Date.now(), list }; provFailAt = 0; return list; }
  } catch (e) { console.warn('[keyReset] provider list failed:', e?.message || e); }
  provFailAt = Date.now();
  return provMemo ? provMemo.list : FALLBACK_PROVIDERS;
}

// ---- which hack belongs to a product (by name) ----
const tokens = (s) => new Set(String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(' ').filter((t) => t.length > 1));
export function suggestProvider(productName, providers) {
  const a = tokens(productName);
  if (!a.size) return null;
  let best = null, bestScore = 0;
  for (const p of providers) {
    const b = tokens(p.name);
    let hit = 0; a.forEach((t) => { if (b.has(t)) hit++; });
    const score = hit / (a.size + b.size - hit || 1);
    if (score > bestScore) { bestScore = score; best = p.id; }
  }
  return bestScore >= 0.5 ? best : null;
}
const rowHash = (row) => crypto.createHash('sha1').update([...tokens(row)].sort().join(' ')).digest('hex').slice(0, 12);
export async function learnedMap() {
  try { const s = await db().collection('config').doc('keyResetMap').get(); return s.exists ? s.data() : {}; } catch (_) { return {}; }
}
export async function learn(row, providerId) {
  try { await db().collection('config').doc('keyResetMap').set({ [`m_${rowHash(row)}`]: Number(providerId) }, { merge: true }); } catch (_) { /* ignore */ }
}
export const learnedFor = (map, row) => { const v = Number(map[`m_${rowHash(row)}`]); return Number.isInteger(v) && v > 0 ? v : null; };

// ---- daily limit per account (protects the supplier's shared daily limit) ----
export const dailyCap = (role) => {
  const n = (k, d) => (Number(process.env[k]) > 0 ? Number(process.env[k]) : d);
  if (['pro_reseller','pro_admin'].includes(role)) return n('KEY_RESET_DAILY_PRO', 30);
  if (role === 'reseller' || role === 'sub_reseller') return n('KEY_RESET_DAILY_RESELLER', 10);
  return n('KEY_RESET_DAILY_USER', 3);
};
export const dayKey = (now = Date.now()) => new Date(now + 5.75 * 3600_000).toISOString().slice(0, 10);   // Nepal day
const usageRef = (uid, day) => db().collection('keyResetUsage').doc(`${uid}_${day}`);
export async function usedToday(uid) { const s = await usageRef(uid, dayKey()).get(); return s.exists ? Number(s.data().count || 0) : 0; }
// take one reset from today's allowance (false when it is used up)
export async function reserve(uid, cap) {
  const ref = usageRef(uid, dayKey());
  return db().runTransaction(async (tx) => {
    const s = await tx.get(ref); const c = s.exists ? Number(s.data().count || 0) : 0;
    if (c >= cap) return false;
    tx.set(ref, { uid, day: dayKey(), count: c + 1 }, { merge: true });
    return true;
  });
}
export async function refund(uid) {
  const ref = usageRef(uid, dayKey());
  await db().runTransaction(async (tx) => { const s = await tx.get(ref); const c = s.exists ? Number(s.data().count || 0) : 0; if (c > 0) tx.set(ref, { count: c - 1 }, { merge: true }); }).catch(() => {});
}

export const maskKey = (k) => { k = String(k || ''); return k.length > 10 ? `${k.slice(0, 5)}…${k.slice(-4)}` : '…'; };

// the keys an account bought (a reset is only allowed for these)
export function ownedKeys(userData) {
  const out = [];
  for (const h of (userData && userData.purchaseHistory) || []) {
    const ks = Array.isArray(h.keys) ? h.keys : [h.key];
    for (const k of ks) if (k && typeof k === 'string') out.push({ key: k.trim(), row: h.row || h.name || '', name: h.name || '', duration: h.duration || '', at: h.at || '' });
  }
  return out;
}

// only plain values from the supplier's details, short
export function cleanDetails(o, max = 12) {
  const r = {};
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o).slice(0, max)) if (['string', 'number', 'boolean'].includes(typeof v)) r[String(k).slice(0, 40)] = String(v).slice(0, 120);
  return r;
}
