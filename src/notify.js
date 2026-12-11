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
export async function saveSub(uid, endpoint) {
  if (!allowed(endpoint)) return false;
  await db().collection('pushSubs').doc(crypto.createHash('sha256').update(endpoint).digest('hex')).set({ uid, endpoint });
  return true;
}

async function push(uid) {
  const col = db().collection('pushSubs');
  const snap = await (uid ? col.where('uid', '==', uid) : col).get();
  const { pub, priv } = await keys();
  const p = Buffer.from(pub, 'base64url');
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: priv, x: b64(p.subarray(1, 33)), y: b64(p.subarray(33)) } });
  await Promise.allSettled(snap.docs.map(async (doc) => {
    const { endpoint } = doc.data();
    const body = `${b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: 'mailto:admin@example.com' }))}`;
    const sig = crypto.sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' });
    const r = await fetch(endpoint, { method: 'POST', headers: { TTL: '86400', Urgency: 'high', Authorization: `vapid t=${body}.${b64(sig)}, k=${pub}` }, signal: AbortSignal.timeout(10000) });
    if (r.status === 404 || r.status === 410) await doc.ref.delete();
  }));
}

export async function sendNotification({ title, message, type, uid = '' }) {
  await db().collection('notifications').add({ title, message, type, uid, at: Date.now() });
  push(uid).catch((e) => console.error('[push]', e.message));
}

export async function listFor(uid) {
  const col = db().collection('notifications');
  const [a, b, u] = await Promise.all([col.where('uid', '==', '').get(), col.where('uid', '==', uid).get(), db().collection('users').doc(uid).get()]);
  const { notifClearedAt = 0, notifReadAt = 0 } = u.data() || {};
  const items = [...a.docs, ...b.docs].map((d) => d.data()).filter((n) => n.at > notifClearedAt)
    .sort((x, y) => y.at - x.at).slice(0, 50);
  return { items, unread: items.filter((n) => n.at > notifReadAt).length };
}
export const mark = (uid, field) => db().collection('users').doc(uid).set({ [field]: Date.now() }, { merge: true });
