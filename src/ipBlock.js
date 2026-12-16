// IP BLOCK: a failed Pro login blocks the visitor's IP for 15 minutes on the WHOLE site (every API call and, through
// includes/ipguard.php, every PHP page). Survives a refresh, a cleared cache and a backend restart.
//   IP_BLOCK_MINUTES     minutes a block lasts          (default 15)
//   IP_BLOCK_AFTER_FAILS failed pro logins before block (default 1)
//   SITE_GUARD_KEY       shared secret the PHP site sends to /api/ip-status/check (set the same value in the PHP .env)
import crypto from 'node:crypto';
import { db } from './firebase.js';

const num = (v, d) => (Number(v) > 0 ? Number(v) : d);
export const BLOCK_MS = num(process.env.IP_BLOCK_MINUTES, 15) * 60_000;
export const BLOCK_AFTER_FAILS = Math.round(num(process.env.IP_BLOCK_AFTER_FAILS, 1));
const COL = 'ipBlocks';

const blocks = new Map();      // ip -> { until, requestId, at }
const fails = new Map();       // ip -> { count, at }
const idFor = (ip) => crypto.createHash('sha256').update(String(ip)).digest('hex').slice(0, 32);
const reqId = () => crypto.randomBytes(4).toString('hex').slice(0, 7);

function sweep(now = Date.now()) {
  for (const [ip, b] of blocks) if (b.until <= now) blocks.delete(ip);
  for (const [ip, f] of fails) if (now - f.at > BLOCK_MS) fails.delete(ip);
}

export function blockInfo(ip, now = Date.now()) {
  const b = blocks.get(String(ip));
  if (!b) return null;
  if (b.until <= now) { blocks.delete(String(ip)); return null; }
  return b;
}

// Records one failed attempt; returns the block when this attempt tripped (or hit) it, else null.
export function recordFailure(ip) {
  ip = String(ip || 'unknown');
  const now = Date.now();
  sweep(now);
  const existing = blockInfo(ip, now);
  if (existing) return existing;
  const f = fails.get(ip) || { count: 0, at: now };
  f.count += 1; f.at = now; fails.set(ip, f);
  if (f.count < BLOCK_AFTER_FAILS) return null;
  fails.delete(ip);
  const b = { until: now + BLOCK_MS, requestId: reqId(), at: now };
  blocks.set(ip, b);
  db().collection(COL).doc(idFor(ip)).set({ ip, ...b }).catch((e) => console.error('[ipBlock] save failed:', e?.message || e));
  return b;
}

export function unblock(ip) {
  const had = blocks.delete(String(ip));
  db().collection(COL).doc(idFor(ip)).delete().catch(() => {});
  return had;
}
export function unblockAll() {
  const n = blocks.size;
  for (const ip of [...blocks.keys()]) unblock(ip);
  return n;
}
export const listBlocks = () => { sweep(); return [...blocks.entries()].map(([ip, b]) => ({ ip, ...b })); };

// Reload live blocks after a restart.
export async function loadBlocks() {
  try {
    const snap = await db().collection(COL).where('until', '>', Date.now()).get();
    snap.forEach((d) => { const x = d.data(); if (x.ip) blocks.set(x.ip, { until: x.until, requestId: x.requestId || reqId(), at: x.at || 0 }); });
  } catch (e) { console.error('[ipBlock] load failed:', e?.message || e); }
}

export const blockedBody = (b) => ({
  success: false, code: 'IP_BLOCKED', error: 'Access denied.',
  until: b.until, serverNow: Date.now(), requestId: b.requestId,
});

// Global guard: a blocked IP gets 403 on every API route (Telegram webhooks, the root ping and the status check stay open).
export function ipBlockGuard(req, res, next) {
  const p = req.path || '';
  if (p === '/' || p === '/health' || p.startsWith('/api/telegram/') || p.startsWith('/api/ip-status')) return next();
  const b = blockInfo(req.ip);
  if (!b) return next();
  res.setHeader('Cache-Control', 'no-store');
  return res.status(403).json(blockedBody(b));
}
