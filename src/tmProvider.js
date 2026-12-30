// Second supplier: TM PANEL reseller API (https://tmpanel.shop/api.php). Separate from the old API.
import { db } from './firebase.js';

const envUrl = String(process.env.TMPANEL_API_URL || '').trim();
const URL_ = /^https:\/\//i.test(envUrl) ? envUrl : 'https://tmpanel.shop/api.php';
// a key pasted into the URL variable by mistake is still used as the key, never as an address
const envKey = () => String(process.env.TMPANEL_API_KEY || (envUrl.startsWith('ezs_') ? envUrl : '')).trim();
const cfgRef = () => db().collection('config').doc('tmProvider');
export const DEFAULTS = { rate: 150, userPct: 30, resellerPct: 15, proPct: 10 };
export async function getTmConfig() { return { ...DEFAULTS, ...((await cfgRef().get()).data() || {}) }; }
export async function saveTmConfig(patch) {
  const out = {};
  for (const k of Object.keys(DEFAULTS)) { const n = Number(patch?.[k]); if (patch?.[k] !== '' && patch?.[k] != null && n >= 0 && n <= 1000) out[k] = n; }
  if (out.rate === 0) delete out.rate;
  if (String(patch?.apiKey || '').trim()) out.apiKey = String(patch.apiKey).trim();
  await cfgRef().set(out, { merge: true });
}

async function call(query, body) {
  const key = (await getTmConfig()).apiKey || envKey();
  if (!key) throw new Error('TM API key is not set.');
  const res = await fetch(`${URL_}${query}`, {
    method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(40_000),
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { throw new Error(`TM API did not return JSON (HTTP ${res.status}).`); }
  if (!res.ok || json.success === false || json.status === 'error' || json.status === false) throw new Error(String(json.message || json.error || json.msg || `TM API error ${res.status}`).slice(0, 160));
  return json;
}

const pick = (o, names) => names.map((n) => o?.[n]).find((v) => v !== undefined && v !== null && v !== '');
// Reads plans whether they are nested under products or returned as one flat list.
export function parsePlans(json) {
  const out = []; const seen = new Set();
  const walk = (node, parent) => {
    if (Array.isArray(node)) return node.forEach((x) => walk(x, parent));
    if (!node || typeof node !== 'object') return;
    const price = Number(String(pick(node, ['reseller_price', 'reseller_rate', 'price', 'rate', 'amount']) ?? '').replace(/[^0-9.]/g, ''));
    const planId = pick(node, ['plan_id', 'duration_id', 'id']);
    const kids = Object.values(node).filter((v) => v && typeof v === 'object');
    const nested = kids.some((v) => Array.isArray(v) && v.length && typeof v[0] === 'object');
    if (!nested && planId !== undefined && price > 0 && !seen.has(String(planId))) {
      seen.add(String(planId));
      out.push({
        planId: String(planId), price, stock: pick(node, ['stock', 'available_stock', 'available']) ?? null,
        product: String(pick(node, ['product_name', 'product']) || pick(parent, ['product_name', 'name', 'title']) || 'TM product'),
        productId: String(pick(node, ['product_id', 'pid']) || pick(parent, ['product_id', 'pid', 'id']) || planId),
        duration: String(pick(node, ['duration', 'plan_name', 'name', 'label', 'title', 'days']) || `Plan ${planId}`),
      });
    }
    const next = pick(node, ['product_name', 'name', 'title']) ? node : parent;
    kids.forEach((v) => walk(v, next));
  };
  walk(json, null);
  return out;
}
export async function fetchTmPlans() {
  const json = await call('?action=plans');
  const plans = parsePlans(json);
  return { plans, sample: plans.length ? '' : JSON.stringify(json).slice(0, 600) };
}

function findKey(node, inKeyField) {
  if (typeof node === 'string') return inKeyField && node.trim().length >= 4 ? node.trim() : null;
  if (!node || typeof node !== 'object') return null;
  for (const [k, v] of Object.entries(node)) {
    const hit = findKey(v, /^(license_?keys?|keys?|key_?code|code)$/i.test(k) || (inKeyField && Array.isArray(node)));
    if (hit) return hit;
  }
  return null;
}
export async function buyTmKey(planId) {
  const json = await call('', { action: 'generate_key', plan_id: Number(planId), quantity: 1 });
  const key = findKey(json, false);
  // every order is kept, so a paid key can always be recovered
  await db().collection('tmOrders').add({ planId: String(planId), key: key || '', response: JSON.stringify(json).slice(0, 2000), at: Date.now() }).catch(() => {});
  if (!key) throw new Error('The supplier did not return a key. Contact support.');
  return key;
}
