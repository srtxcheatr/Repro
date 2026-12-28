import crypto from 'node:crypto';
import { db } from './firebase.js';

const b64 = (v) => Buffer.from(v).toString('base64url');
let vapid;
// VAPID keys are created once and kept in Firestore (server-only access).
async function keys() {
  if (vapid) return vapid;
  const ref = db().collection('meta').doc('vapid');
  vapid = await db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (s.exists) return s.data();
    const k = crypto.createECDH('prime256v1'); k.generateKeys();
    const d = { pub: b64(k.getPublicKey()), priv: b64(k.getPrivateKey()) };
    tx.set(ref, d); return d;
  });
  return vapid;
}
export const publicKey = async () => (await keys()).pub;

const allowed = (u) => {
  try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/.test(x.hostname); }
  catch { return false; }
};
export async function saveSub(uid, endpoint, keys) {
  if (!allowed(endpoint)) return false;
  const p256dh = String(keys?.p256dh || ''), auth = String(keys?.auth || '');
  const ok = Buffer.from(p256dh, 'base64url').length === 65 && Buffer.from(auth, 'base64url').length === 16;
  await db().collection('pushSubs').doc(crypto.createHash('sha256').update(endpoint).digest('hex')).set({ uid, endpoint, ...(ok ? { p256dh, auth } : {}) });
  return true;
}

// RFC 8291 (aes128gcm) so the push can carry the title and message.
export function encrypt(payload, p256dh, auth) {
  const ua = Buffer.from(p256dh, 'base64url'), authSecret = Buffer.from(auth, 'base64url');
  const e = crypto.createECDH('prime256v1'); const asPub = e.generateKeys();
  const ikm = Buffer.from(crypto.hkdfSync('sha256', e.computeSecret(ua), authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), ua, asPub]), 32));
  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(JSON.stringify(payload)), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, body]);
}

async function push(uid, payload) {
  const col = db().collection('pushSubs');
  const snap = await (uid ? col.where('uid', '==', uid) : col).get();
  const { pub, priv } = await keys();
  const p = Buffer.from(pub, 'base64url');
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: priv, x: b64(p.subarray(1, 33)), y: b64(p.subarray(33)) } });
  const stat = { devices: snap.size, withText: 0, noKeys: 0, sent: 0, failed: 0 };
  await Promise.allSettled(snap.docs.map(async (doc) => {
    const { endpoint, p256dh, auth } = doc.data();
    const hasKeys = p256dh && auth;
    if (hasKeys) stat.withText++; else stat.noKeys++;
    try {
      const body = `${b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: 'mailto:admin@example.com' }))}`;
      const sig = crypto.sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' });
      const r = await fetch(endpoint, { method: 'POST', headers: { TTL: '86400', Urgency: 'high', Authorization: `vapid t=${body}.${b64(sig)}, k=${pub}`, ...(hasKeys ? { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream' } : {}) }, body: hasKeys ? encrypt(payload, p256dh, auth) : undefined, signal: AbortSignal.timeout(10000) });
      if (r.status === 404 || r.status === 410) { await doc.ref.delete(); stat.failed++; }
      else if (r.ok) stat.sent++; else stat.failed++;
    } catch (_) { stat.failed++; }
  }));
  return stat;
}

export async function sendNotification({ title, message, type, uid = '' }) {
  await db().collection('notifications').add({ title, message, type, uid, at: Date.now() });
  cache.delete(uid ? 'n:' + uid : 'all');
  // returns how many phones were reached (the admin panel shows it)
  return push(uid, { title: String(title).slice(0, 80), body: String(message).slice(0, 1000), url: '/dashboard.php#notifications' })
    .catch((e) => { console.error('[push]', e.message); return { devices: 0, withText: 0, noKeys: 0, sent: 0, failed: 0 }; });
}

// Cached to save Firestore reads: every page load used to re-read every announcement.
const cache = new Map();
async function cached(key, ms, read) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value;
  try {
    const value = await read();
    if (cache.size > 5000) cache.clear();
    cache.set(key, { at: Date.now(), value });
    return value;
  } catch (e) { if (hit) return hit.value; throw e; }   // quota hit: show the older copy
}
export async function listFor(uid) {
  const col = db().collection('notifications');
  const rows = async (id) => (await col.where('uid', '==', id).get()).docs.map((d) => d.data());
  const [a, b, seen] = await Promise.all([cached('all', 10 * 60_000, () => rows('')), cached('n:' + uid, 5 * 60_000, () => rows(uid)),
    cached('u:' + uid, 5 * 60_000, async () => (await db().collection('users').doc(uid).get()).data() || {})]);
  const { notifClearedAt = 0, notifReadAt = 0 } = seen;
  const items = [...a, ...b].filter((n) => n.at > notifClearedAt).sort((x, y) => y.at - x.at).slice(0, 50);
  return { items, unread: items.filter((n) => n.at > notifReadAt).length };
}
export const mark = async (uid, field) => {
  await db().collection('users').doc(uid).set({ [field]: Date.now() }, { merge: true });
  cache.delete('u:' + uid);
};

// The service worker calls this when a push arrives WITHOUT text (an old subscription that has no encryption keys saved):
// it sends its own push endpoint and gets back the newest notice for that device, so the phone still shows the real title + message.
export async function latestForEndpoint(endpoint, maxAgeMs = 15 * 60_000) {
  if (!allowed(endpoint)) return null;
  const sub = await db().collection('pushSubs').doc(crypto.createHash('sha256').update(endpoint).digest('hex')).get();
  const uid = sub.exists ? String(sub.data().uid || '') : '';
  const snap = await db().collection('notifications').where('at', '>', Date.now() - maxAgeMs).get();
  const mine = snap.docs.map((d) => d.data()).filter((n) => n.uid === '' || (uid && n.uid === uid)).sort((a, b) => b.at - a.at)[0];
  return mine ? { title: String(mine.title).slice(0, 80), body: String(mine.message).slice(0, 1000), url: '/dashboard.php#notifications' } : null;
}
