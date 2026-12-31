// src by SRT X CHEATS. Copy right SRT X CHEATS
// DOWNLOAD PAGES: every product (by its name = "row") can have its own download page made in the admin panel:
//   V1  title / description / url / video (Vimeo embed code),  V2 ...   Every field is optional.
// Nothing set -> the page shows only "Telegram download" with the product's own link (provider link).
import crypto from 'node:crypto';
import { db } from './firebase.js';

const COL = 'productDownloads';
export const MAX_VERSIONS = 15;

const norm = (row) => String(row || '').trim().toLowerCase().replace(/\s+/g, ' ');
export const dlKey = (row) => crypto.createHash('sha1').update(norm(row)).digest('hex').slice(0, 20);

// Vimeo: the pasted <iframe ...> code (or a vimeo.com link) -> { id, h }.  The page builds its OWN iframe from these two values,
// so pasted HTML / scripts / other hosts can never reach the site.
export function parseVimeo(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  let url = s;
  const m = s.match(/<iframe[^>]*\ssrc\s*=\s*["']([^"']+)["']/i);
  if (m) url = m[1].replace(/&amp;/g, '&');
  let u; try { u = new URL(url); } catch (_) { return null; }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase();
  let id = '', h = '';
  if (host === 'player.vimeo.com') {
    const p = u.pathname.match(/^\/video\/(\d{5,12})\/?$/); if (!p) return null;
    id = p[1]; h = u.searchParams.get('h') || '';
  } else if (host === 'vimeo.com' || host === 'www.vimeo.com') {
    const p = u.pathname.match(/^\/(?:[\w-]+\/)*(\d{5,12})(?:\/([0-9a-f]{6,20}))?\/?$/i); if (!p) return null;
    id = p[1]; h = p[2] || u.searchParams.get('h') || '';
  } else return null;
  return { id, h: /^[0-9a-f]{6,20}$/i.test(h) ? h.toLowerCase() : '' };
}
export const vimeoText = (v) => (v && v.id ? `https://vimeo.com/${v.id}${v.h ? '/' + v.h : ''}` : '');

function cleanUrl(v, label) {
  const s = String(v || '').trim();
  if (!s) return '';
  if (s.length > 500 || !/^https?:\/\/[^\s<>"']+$/i.test(s)) { const e = new Error(`${label}: enter a full link that starts with https://`); e.status = 400; throw e; }
  return s;
}
// admin input -> what is stored. Completely empty versions are dropped.
export function cleanVersions(arr) {
  if (!Array.isArray(arr)) { const e = new Error('versions must be a list'); e.status = 400; throw e; }
  const out = [];
  arr.slice(0, MAX_VERSIONS).forEach((v, i) => {
    const n = `V${i + 1}`;
    const title = String(v?.title || '').trim().slice(0, 80);
    const description = String(v?.description || '').trim().slice(0, 400);
    const url = cleanUrl(v?.url, `${n} URL`);
    const raw = String(v?.video || '').trim();
    const video = parseVimeo(raw);
    if (raw && !video) { const e = new Error(`${n} video: paste the Vimeo embed code (the <iframe …> code) or a vimeo.com link`); e.status = 400; throw e; }
    if (title || description || url || video) out.push({ title, description, url, video });
  });
  return out;
}

export async function getPage(row) {
  const s = await db().collection(COL).doc(dlKey(row)).get();
  return s.exists ? s.data() : null;
}
export async function savePage(row, versions) {
  row = String(row || '').trim();
  if (!row) { const e = new Error('Choose a product'); e.status = 400; throw e; }
  const clean = cleanVersions(versions);
  if (!clean.length) { await db().collection(COL).doc(dlKey(row)).delete().catch(() => {}); return { versions: [], removed: true }; }
  await db().collection(COL).doc(dlKey(row)).set({ row, versions: clean, updatedAt: Date.now() });
  return { versions: clean, removed: false };
}
export async function deletePage(row) { await db().collection(COL).doc(dlKey(row)).delete(); }
export async function listPages() {
  const snap = await db().collection(COL).get();
  return snap.docs.map((d) => ({ row: d.data().row, count: (d.data().versions || []).length }));
}

// Real shape of a Vimeo video (so a vertical Short and a wide video each get the right frame). Vimeo's public oEmbed answer, cached 24 h.
const sizeCache = new Map();
async function vimeoSize(v) {
  const k = `${v.id}/${v.h || ''}`, hit = sizeCache.get(k);
  if (hit && Date.now() - hit.at < 24 * 3600_000) return hit.size;
  let size = null;
  try {
    const target = `https://vimeo.com/${v.id}${v.h ? '/' + v.h : ''}`;
    const r = await fetch(`https://vimeo.com/api/oembed.json?url=${encodeURIComponent(target)}`, { signal: AbortSignal.timeout(5000) });
    if (r.ok) { const j = await r.json(); const w = Number(j.width), h = Number(j.height); if (w > 0 && h > 0) size = { width: w, height: h }; }
  } catch (_) { /* the page measures the video itself when this fails */ }
  sizeCache.set(k, { size, at: size ? Date.now() : Date.now() - 23 * 3600_000 });   // a failed lookup is retried after about an hour
  return size;
}

// what the public download page shows
export async function getPublicPage(row) {
  row = String(row || '').trim();
  if (!row || row.length > 160) return null;
  const [page, prods] = await Promise.all([getPage(row), db().collection('customProducts').where('row', '==', row).limit(60).get()]);
  if (!page && prods.empty) return null;
  const docs = prods.docs.map((d) => d.data());
  return {
    row,
    image: (docs.find((d) => d.image) || {}).image || '',
    telegramLink: (docs.find((d) => d.downloadLink) || {}).downloadLink || '',     // provider link (or the one set for the product)
    versions: await Promise.all(((page && page.versions) || []).map(async (v) => ({
      title: v.title || '', description: v.description || '', url: v.url || '',
      video: v.video && v.video.id ? { id: v.video.id, h: v.video.h || '', ...(await vimeoSize(v.video) || {}) } : null,
    }))),
  };
}
