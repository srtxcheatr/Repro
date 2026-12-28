// API caller IPs per account: call counts + block / approve. Counts are saved once a minute to spare quota.
import admin from 'firebase-admin';
import { db } from './firebase.js';
const cache = new Map(), pending = new Map();
const ref = (uid) => db().collection('apiIps').doc(uid);
export async function getIps(uid) {
  const hit = cache.get(uid);
  if (hit && Date.now() - hit.at < 30_000) return hit.ips;
  const ips = (await ref(uid).get()).data()?.ips || {};
  cache.set(uid, { at: Date.now(), ips });
  return ips;
}
export async function setIpBlocked(uid, ip, blocked) {
  await ref(uid).set({ ips: { [ip]: { blocked } } }, { merge: true });
  cache.delete(uid);
}
export function countCall(uid, ip, ok) {
  const k = `${uid}|${ip}`; const p = pending.get(k) || { uid, ip, ok: 0, fail: 0 };
  p[ok ? 'ok' : 'fail']++; p.last = Date.now(); pending.set(k, p);
}
export async function flushIps() {
  const rows = [...pending.values()]; pending.clear();
  const inc = admin.firestore.FieldValue.increment;
  for (const p of rows) await ref(p.uid).set({ ips: { [p.ip]: { ok: inc(p.ok), fail: inc(p.fail), last: p.last } } }, { merge: true }).catch(() => {});
  rows.forEach((p) => cache.delete(p.uid));
}
setInterval(flushIps, 60_000).unref();
