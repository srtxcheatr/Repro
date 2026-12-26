// src by SRT X CHEATS. Copy right SRT X CHEATS
// TELEGRAM STORE BOT - the whole store inside Telegram (public users).
//   Admin panel -> "TG Store Bot" tab: paste the bot token once (stored in Firestore config/storeBot, never sent back to the browser).
//   Connect an account (2 ways):
//     1) send the store UID to the bot -> the bot makes a 6 digit code -> the code is shown in the store (Dashboard) and sent as an
//        in-app notification -> the user sends the code back.
//     2) Dashboard -> "Buy from Telegram bot" -> one-time link  t.me/<bot>?start=link_<token>  -> connected automatically.
//   After that: name / gmail / number / uid / balance (NRP + $ credit) and  [Shop] [Settings] [History] [Add balance].
//   Words like "add money", "balance", "buy", "shop", "history" in a normal message do the same.
//   Add balance = store QR -> amount -> eSewa transaction code -> the private admin bot gets Load / Cancel (same as website deposits).
import crypto from 'node:crypto';
import { db } from './firebase.js';
import { esc } from './telegram.js';
import { createQrTopup, QR_MIN_AMOUNT, QR_MAX_AMOUNT } from './topupQr.js';
import { getLiveCatalog } from './srt_storage_product.js';
import { getNrpPerUsd } from './currency.js';
import { referrerOf, withReferralFee } from './referral.js';
import { sendNotification } from './notify.js';
import { startCheckoutDirect, getCheckoutJob } from '../routes/purchase.js';

const CFG_DOC = ['config', 'storeBot'];
const LONG = '_'.repeat(25);
const PAGE = 8;

// ───────────────────────── config (admin panel) ─────────────────────────
let cfgMemo = null, cfgAt = 0;
export async function getBotConfig({ fresh = false } = {}) {
  if (!fresh && cfgMemo && Date.now() - cfgAt < 20_000) return cfgMemo;
  let d = {};
  try { const s = await db().collection(CFG_DOC[0]).doc(CFG_DOC[1]).get(); d = s.exists ? s.data() : {}; } catch (e) { console.warn('[store-bot] config read failed:', e?.message || e); }
  cfgMemo = { token: String(d.token || ''), username: String(d.username || ''), secret: String(d.secret || ''), enabled: d.enabled !== false && !!d.token, botName: String(d.botName || '') };
  cfgAt = Date.now();
  return cfgMemo;
}
const dropMemo = () => { cfgMemo = null; };

async function tgCall(token, method, body, timeoutMs = 9000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), signal: ctl.signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) console.warn(`[store-bot] ${method} failed: ${j.description || r.status}`);
    return j;
  } catch (e) { console.warn(`[store-bot] ${method} error: ${e?.name || 'unknown'}`); return null; }
  finally { clearTimeout(t); }
}
async function api(method, body, timeoutMs) {
  const c = await getBotConfig();
  if (!c.token || !c.enabled) return null;
  return tgCall(c.token, method, body, timeoutMs);
}

const publicBase = () => String(process.env.PUBLIC_BACKEND_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');

export async function registerStoreWebhook() {
  const c = await getBotConfig({ fresh: true });
  if (!c.token || !c.enabled) return { ok: false, error: 'No bot token saved' };
  const base = publicBase();
  if (!base.startsWith('https://')) return { ok: false, error: 'Set PUBLIC_BACKEND_URL (https) on the backend so Telegram can reach it' };
  const r = await tgCall(c.token, 'setWebhook', { url: `${base}/api/telegram/store-webhook`, secret_token: c.secret, allowed_updates: ['message', 'callback_query'], drop_pending_updates: false });
  await tgCall(c.token, 'setMyCommands', { commands: [
    { command: 'start', description: 'Start / connect your account' }, { command: 'menu', description: 'Main menu' }, { command: 'shop', description: 'Buy a product' },
    { command: 'balance', description: 'My balance' }, { command: 'deposit', description: 'Add balance' }, { command: 'history', description: 'My purchases' },
    { command: 'cancel', description: 'Cancel what I am doing' },
  ] });
  return r?.ok ? { ok: true } : { ok: false, error: r?.description || 'Telegram refused the webhook' };
}

// Save a new token: check it with getMe, store it, register the webhook.
export async function saveBotToken(token) {
  token = String(token || '').trim();
  if (!/^\d{6,12}:[A-Za-z0-9_-]{30,60}$/.test(token)) return { ok: false, error: 'This does not look like a bot token (123456789:AA...). Copy it from @BotFather.' };
  const me = await tgCall(token, 'getMe', {});
  if (!me?.ok) return { ok: false, error: `Telegram did not accept this token${me?.description ? ': ' + me.description : ''}` };
  const prev = await getBotConfig({ fresh: true });
  const secret = prev.secret && prev.token === token ? prev.secret : crypto.randomBytes(24).toString('hex');
  await db().collection(CFG_DOC[0]).doc(CFG_DOC[1]).set({ token, secret, enabled: true, username: me.result.username || '', botName: me.result.first_name || '', savedAt: Date.now() }, { merge: true });
  dropMemo();
  const w = await registerStoreWebhook();
  return { ok: true, username: me.result.username || '', webhook: w };
}
export async function setBotEnabled(enabled) {
  await db().collection(CFG_DOC[0]).doc(CFG_DOC[1]).set({ enabled: !!enabled }, { merge: true });
  dropMemo();
  const c = await getBotConfig({ fresh: true });
  if (c.token) { if (enabled) await registerStoreWebhook(); else await tgCall(c.token, 'deleteWebhook', { drop_pending_updates: false }); }
  return { ok: true };
}
export async function removeBot() {
  const c = await getBotConfig({ fresh: true });
  if (c.token) await tgCall(c.token, 'deleteWebhook', { drop_pending_updates: true });
  await db().collection(CFG_DOC[0]).doc(CFG_DOC[1]).delete();
  dropMemo();
  return { ok: true };
}
export async function botStatus() {
  const c = await getBotConfig({ fresh: true });
  const out = { configured: !!c.token, enabled: c.enabled, username: c.username, botName: c.botName, tokenHint: c.token ? `${c.token.slice(0, 4)}…${c.token.slice(-4)}` : '', linkedUsers: 0, webhook: null };
  if (c.token) {
    try { out.linkedUsers = (await db().collection('tgStoreLinks').count().get()).data().count; } catch (_) { /* older SDK */ }
    const w = await tgCall(c.token, 'getWebhookInfo', {}, 6000);
    if (w?.ok) out.webhook = { url: w.result.url || '', pending: w.result.pending_update_count || 0, lastError: w.result.last_error_message || '' };
  }
  return out;
}
export const verifyWebhookSecret = async (given) => {
  const c = await getBotConfig();
  if (!c.token || !c.enabled || !c.secret || !given) return false;
  const a = Buffer.from(String(given)), b = Buffer.from(c.secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// ───────────────────────── store side (used by routes/store-bot.js) ─────────────────────────
export async function createStoreLink(uid) {
  const c = await getBotConfig();
  if (!c.token || !c.enabled || !c.username) return '';
  const token = crypto.randomBytes(9).toString('base64url');
  await db().collection('tgStoreLinkTokens').doc(token).set({ uid, exp: Date.now() + 15 * 60_000 });
  return `https://t.me/${c.username}?start=link_${token}`;
}
export async function storeBotInfoFor(uid) {
  const c = await getBotConfig();
  const out = { enabled: !!(c.token && c.enabled), username: c.username, linked: false, tgUsername: '', pending: null };
  if (!out.enabled) return out;
  const u = await db().collection('users').doc(uid).get();
  const t = u.exists ? u.data().telegramStore : null;
  if (t && t.tgId) { out.linked = true; out.tgUsername = t.username || ''; }
  const p = await db().collection('tgStorePending').doc(uid).get();
  if (p.exists && p.data().exp > Date.now()) out.pending = { code: p.data().code, expiresIn: Math.round((p.data().exp - Date.now()) / 1000) };
  return out;
}
export async function unlinkUid(uid) {
  const u = await db().collection('users').doc(uid).get();
  const t = u.exists ? u.data().telegramStore : null;
  if (t && t.tgId) await db().collection('tgStoreLinks').doc(String(t.tgId)).delete().catch(() => {});
  await db().collection('users').doc(uid).set({ telegramStore: null }, { merge: true });
  await db().collection('tgStorePending').doc(uid).delete().catch(() => {});
  return !!(t && t.tgId);
}

// ───────────────────────── telegram helpers ─────────────────────────
const say = (chat_id, text, extra = {}) => api('sendMessage', { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
async function show(chat, mid, text, kb) {                       // edit the button message when possible, else send a new one
  const extra = kb ? { reply_markup: { inline_keyboard: kb } } : {};
  if (mid) {
    const r = await api('editMessageText', { chat_id: chat, message_id: mid, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
    if (r?.ok || /not modified/i.test(r?.description || '')) return r;
  }
  return say(chat, text, extra);
}
const answer = (id, text = '', alert = false) => api('answerCallbackQuery', { callback_query_id: id, text: text.slice(0, 180), show_alert: alert });
export async function notifyStoreUser(chatId, text) { if (chatId) try { await say(chatId, text); } catch (_) { /* ignore */ } }

const hits = new Map();
function allow(id, max, windowMs) {
  const now = Date.now(); const arr = (hits.get(id) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { hits.set(id, arr); return false; }
  arr.push(now); hits.set(id, arr); if (hits.size > 5000) hits.clear(); return true;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// QR image (uploaded straight to Telegram, cached)
const qrUrl = () => process.env.DEPOSIT_QR_URL || `${String(process.env.SITE_URL || 'https://www.srtxcheats.com').replace(/\/+$/, '')}/assets/img/srtx-pay-qr.jpg`;
let qrCache = null;
async function fetchQr() {
  if (qrCache && Date.now() - qrCache.at < 10 * 60_000) return qrCache;
  try {
    const r = await fetch(qrUrl(), { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length) throw new Error('empty');
    qrCache = { buf, type: r.headers.get('content-type') || 'image/jpeg', at: Date.now() };
  } catch (e) { console.warn('[store-bot] QR fetch failed:', e?.message || e); }
  return qrCache;
}
async function sendQr(chat, caption) {
  const c = await getBotConfig(); const qr = await fetchQr();
  if (!c.token || !qr) return null;
  const form = new FormData();
  form.append('chat_id', String(chat)); form.append('caption', caption); form.append('parse_mode', 'HTML');
  form.append('photo', new Blob([qr.buf], { type: qr.type }), 'srtx-pay-qr.jpg');
  try {
    const r = await fetch(`https://api.telegram.org/bot${c.token}/sendPhoto`, { method: 'POST', body: form, signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    return j.ok ? j : null;
  } catch (_) { return null; }
}

// ───────────────────────── data helpers ─────────────────────────
const sessions = () => db().collection('tgStoreSessions');
const links = () => db().collection('tgStoreLinks');
const SESSION_TTL = 30 * 60_000;
const setSession = (tgId, s) => sessions().doc(tgId).set({ ...s, exp: Date.now() + SESSION_TTL });
const clearSession = (tgId) => sessions().doc(tgId).delete().catch(() => {});
async function getSession(tgId) {
  const s = await sessions().doc(tgId).get();
  if (!s.exists) return null;
  if (s.data().exp < Date.now()) { await clearSession(tgId); return null; }
  return s.data();
}
const getUser = async (uid) => { const s = await db().collection('users').doc(uid).get(); return s.exists ? s.data() : null; };
const blocked = (d) => !!(d && (d.ban || d.banned));
const nrp = (n) => `${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })} NRP`;
const usd = (n, rate) => `$${(Math.round((Number(n || 0) / rate + Number.EPSILON) * 100) / 100).toFixed(2)}`;
const both = (n, rate) => `${nrp(n)} · ${usd(n, rate)}`;
const shortHash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 8);
const trunc = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const dateNp = (iso) => { try { return new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch (_) { return ''; } };

const MENU_KB = [[{ text: '👤 Account', callback_data: 'x:acc' }, { text: '📥 Downloads', callback_data: 'x:dl' }], [{ text: '🔌 API', callback_data: 'x:api' }, { text: '🔑 Pi key', callback_data: 'x:pi' }], [{ text: '🛒 Shop', callback_data: 'shop' }, { text: '⚙️ Settings', callback_data: 'set' }], [{ text: '📜 History', callback_data: 'his' }, { text: '💰 Add balance', callback_data: 'dep' }]];

async function profileCard(uid, d) {
  const rate = await getNrpPerUsd();
  const v = (x) => esc(x || 'Not set');
  return [
    `Your name - ${v(d.profileName)}`, `Gmail - ${v(d.email)}`, `Number - ${v(d.profilePhone)}`, `Uid - <code>${esc(uid)}</code>`, '',
    `Balance - ${esc(nrp(d.balance))} - ${esc(usd(d.balance, rate))} credit`,
  ].join('\n');
}
async function sendMenu(chat, mid, uid, d) { return show(chat, mid, await profileCard(uid, d || await getUser(uid) || {}), MENU_KB); }

const WELCOME =
  '👋 <b>Welcome to SRT X CHEATS Store Bot</b>\nBuy keys and manage your balance here in Telegram.\n\n' +
  `Step 1 — send me your <b>Store UID</b>.\n${LONG}\n<b>How to get your UID</b>\n1. Open the website and log in\n2. Menu → <b>Profile</b>\n3. Copy <b>User ID (UID)</b> and send it here\n${LONG}\n` +
  'Faster way: website → <b>Dashboard</b> → <b>Buy from Telegram bot</b> (connects by itself).';

// ───────────────────────── entry point ─────────────────────────
export async function handleStoreUpdate(u) {
  try {
    if (u?.callback_query) return await onCallback(u.callback_query);
    const msg = u?.message;
    if (!msg || msg.chat?.type !== 'private' || !msg.from?.id) return;
    return await onMessage(msg);
  } catch (e) { console.warn('[store-bot] handler error:', e?.message || e); }
}

async function linkOf(tgId) {
  const l = await links().doc(tgId).get();
  if (!l.exists) return null;
  const d = await getUser(l.data().uid);
  if (!d) { await links().doc(tgId).delete().catch(() => {}); return null; }
  return { uid: l.data().uid, d };
}

async function onMessage(msg) {
  const chat = msg.chat.id, tgId = String(msg.from.id);
  const text = String(msg.text || '').trim();
  if (!text) return;
  if (!allow(`m:${tgId}`, 40, 60_000)) return void (await say(chat, '⏳ Too many messages. Please wait a minute.'));

  const start = text.match(/^\/start(?:@\w+)?(?:\s+(\S+))?$/i);
  if (start) {
    const p = start[1] || '';
    if (p.startsWith('link_')) return onLinkToken(chat, msg.from, p.slice(5));
    const lk = await linkOf(tgId);
    if (lk) return sendMenu(chat, null, lk.uid, lk.d);
    await setSession(tgId, { step: 'uid' });
    return void (await say(chat, WELCOME));
  }
  if (/^\/cancel(@\w+)?$/i.test(text)) { await clearSession(tgId); const lk = await linkOf(tgId); return lk ? sendMenu(chat, null, lk.uid, lk.d) : void (await say(chat, '❎ Cancelled. Send /start to begin.')); }

  const lk = await linkOf(tgId);
  const s = await getSession(tgId);

  // ---- not connected: UID -> code ----
  if (!lk) {
    if (s?.step === 'code') return onCode(chat, msg.from, s, text);
    const uid = text.replace(/\s+/g, '');
    if (/^[A-Za-z0-9]{20,40}$/.test(uid)) return onUid(chat, msg.from, uid);
    await setSession(tgId, { step: 'uid' });
    return void (await say(chat, s?.step === 'uid' ? '❌ That is not a UID. Send the <b>User ID (UID)</b> from your website Profile page.' : WELCOME));
  }

  if (blocked(lk.d)) return void (await say(chat, '⛔ This account cannot use the bot right now. Contact support.'));

  // ---- connected: running step ----
  if (/^\/(menu|start)/i.test(text)) { await clearSession(tgId); return sendMenu(chat, null, lk.uid, lk.d); }
  if (s?.step === 'amount') return onAmount(chat, tgId, s, text, lk);
  if (s?.step === 'tx') return onTx(chat, tgId, s, text, lk);
  if (s?.step === 'android') return onAndroid(chat, tgId, s, text, lk);

  // ---- connected: commands and normal words ----
  const t = text.toLowerCase();
  const extra = /^\/(account|profile)\b|\baccount details?\b|\bprofile\b/.test(t) ? 'acc' : /^\/(pikey|pi)\b|\bpi ?key\b/.test(t) ? 'pi'
    : /^\/api\b|\bapi\b/.test(t) ? 'api' : /^\/(download|downloads)\b|\bdownload/.test(t) ? 'dl' : null;
  if (extra) return showExtra(chat, null, lk, extra);
  if (/^\/(shop|buy)\b/.test(t) || /\b(buy|shop|store|product|products|purchase|kharid|key|keys)\b/.test(t)) return showShop(chat, null, lk, 0);
  if (/^\/(deposit|addbalance)\b/.test(t) || /\b(add\s*(money|balance|fund|funds|diamond)|deposit|top[\s-]?up|load|recharge|payment|qr|pay)\b/.test(t)) return startDeposit(chat, tgId, lk);
  if (/^\/balance\b/.test(t) || /\b(balance|wallet|credit|bal)\b/.test(t)) return sendMenu(chat, null, lk.uid, lk.d);
  if (/^\/history\b/.test(t) || /\b(history|orders?|purchases?)\b/.test(t)) return showHistory(chat, null, lk);
  if (/^\/settings?\b/.test(t) || /\b(settings?|profile|account|disconnect)\b/.test(t)) return showSettings(chat, null, lk);
  if (/^\/help\b/.test(t) || /\b(help|support)\b/.test(t)) return void (await say(chat, 'ℹ️ Use the buttons below, or write: <b>buy</b>, <b>balance</b>, <b>add money</b>, <b>history</b>, <b>settings</b>.', { reply_markup: { inline_keyboard: MENU_KB } }));
  return sendMenu(chat, null, lk.uid, lk.d);
}

// ───────────────────────── connecting ─────────────────────────
async function connect(chat, from, uid) {
  const tgId = String(from.id);
  const d = await getUser(uid);
  if (!d) return say(chat, '❌ Account not found. Log in on the website and try again.');
  if (blocked(d)) return say(chat, '⛔ This account cannot use the bot. Contact support.');
  // one Telegram <-> one store account: remove the older links of both sides
  const old = d.telegramStore && d.telegramStore.tgId ? String(d.telegramStore.tgId) : '';
  if (old && old !== tgId) await links().doc(old).delete().catch(() => {});
  const prev = await links().doc(tgId).get();
  if (prev.exists && prev.data().uid !== uid) await db().collection('users').doc(prev.data().uid).set({ telegramStore: null }, { merge: true }).catch(() => {});
  await links().doc(tgId).set({ uid, chat, username: from.username || '', linkedAt: Date.now() });
  await db().collection('users').doc(uid).set({ telegramStore: { tgId, chat, username: from.username || '', linkedAt: new Date().toISOString() } }, { merge: true });
  await db().collection('tgStorePending').doc(uid).delete().catch(() => {});
  await clearSession(tgId);
  await say(chat, '✅ <b>Connected!</b> Your store account is linked to this chat.');
  return sendMenu(chat, null, uid, d);
}

async function onLinkToken(chat, from, token) {
  const ref = db().collection('tgStoreLinkTokens').doc(token);
  const s = await ref.get();
  if (!s.exists || s.data().exp < Date.now()) return void (await say(chat, '❌ This link expired. Open the website → Dashboard → <b>Buy from Telegram bot</b> again.'));
  const uid = s.data().uid;
  await ref.delete().catch(() => {});                       // one-time link
  return connect(chat, from, uid);
}

async function onUid(chat, from, uid) {
  const tgId = String(from.id);
  if (!allow(`u:${tgId}`, 6, 10 * 60_000)) return void (await say(chat, '⏳ Too many tries. Please wait 10 minutes.'));
  const d = await getUser(uid);
  if (!d) return void (await say(chat, '❌ No store account has this UID. Check it in the website Profile page.'));
  if (blocked(d)) return void (await say(chat, '⛔ This account cannot use the bot. Contact support.'));
  const code = String(crypto.randomInt(100000, 1000000));
  await db().collection('tgStorePending').doc(uid).set({ code, tgId, chat, tgUsername: from.username || '', exp: Date.now() + 10 * 60_000, tries: 0 });
  await setSession(tgId, { step: 'code', uid });
  // the owner sees the code in the store (Dashboard card) and as an in-app notification; it is never shown in this chat
  sendNotification({ title: 'Telegram bot verification code', message: `Your code is ${code}. Send it to the Telegram bot. Never share it.`, type: 'announcement', uid }).catch(() => {});
  await say(chat, `🔐 <b>Verification</b>\n${LONG}\nIn your store a <b>verification code</b> is now shown:\nWebsite → <b>Dashboard</b> → <b>Buy from Telegram bot</b> card (also in 🔔 notifications).\n${LONG}\nPlease send me your verification code.`);
}

async function onCode(chat, from, s, text) {
  const tgId = String(from.id);
  const ref = db().collection('tgStorePending').doc(s.uid);
  const p = await ref.get();
  if (!p.exists || p.data().exp < Date.now() || p.data().tgId !== tgId) { await clearSession(tgId); return void (await say(chat, '⌛ The code expired. Send your UID again.')); }
  const digits = text.replace(/\D/g, '');
  if (digits !== p.data().code) {
    const tries = Number(p.data().tries || 0) + 1;
    if (tries >= 5) { await ref.delete().catch(() => {}); await clearSession(tgId); return void (await say(chat, '⛔ Too many wrong codes. Send your UID again to get a new code.')); }
    await ref.set({ tries }, { merge: true });
    return void (await say(chat, `❌ Wrong code (${tries}/5). Check the code in your store and send it again.`));
  }
  return connect(chat, from, s.uid);
}

// ───────────────────────── shop ─────────────────────────
async function groupsFor(lk) {
  const role = lk.d.role || 'user';
  const cat = await getLiveCatalog(role, { profitPercent: lk.d.profitPercent });
  const ref = await referrerOf({ ...lk.d, role });
  const groups = new Map();
  for (const [sku, p] of Object.entries(cat)) {
    if (!p || p.type || !(Number(p.price) > 0)) continue;                         // website-only products (WhatsApp / shop source) are not sold here
    const row = String(p.row || p.name || '').trim(); if (!row) continue;
    const price = ref ? withReferralFee(p.price).total : Number(p.price);
    const unavailable = !!(p.maintenance || p.outOfStock || (p.stockMode && !(Number(p.stock) > 0)));
    if (!groups.has(row)) groups.set(row, []);
    groups.get(row).push({ sku, row, duration: String(p.duration || ''), price, unavailable, p });
  }
  return groups;
}

async function showShop(chat, mid, lk, page) {
  const groups = await groupsFor(lk);
  const rows = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  if (!rows.length) return show(chat, mid, '🛒 No products are available right now. Please try again later.', [[{ text: '⬅ Menu', callback_data: 'menu' }]]);
  const pages = Math.ceil(rows.length / PAGE); page = Math.min(Math.max(0, page), pages - 1);
  const kb = rows.slice(page * PAGE, page * PAGE + PAGE).map(([row, items]) => [{ text: `${items.every((i) => i.unavailable) ? '🔴 ' : ''}${trunc(row, 50)}`, callback_data: `pr:${shortHash(row)}` }]);
  const nav = [];
  if (page > 0) nav.push({ text: '⬅ Prev', callback_data: `sp:${page - 1}` });
  nav.push({ text: `${page + 1}/${pages}`, callback_data: 'noop' });
  if (page < pages - 1) nav.push({ text: 'Next ➡', callback_data: `sp:${page + 1}` });
  kb.push(nav, [{ text: '⬅ Menu', callback_data: 'menu' }]);
  return show(chat, mid, `🛒 <b>Shop</b>\nChoose a product:`, kb);
}

async function showProduct(chat, mid, lk, hash) {
  const groups = await groupsFor(lk); const rate = await getNrpPerUsd();
  const hit = [...groups.entries()].find(([row]) => shortHash(row) === hash);
  if (!hit) return showShop(chat, mid, lk, 0);
  const [row, items] = hit;
  const sorted = [...items].sort((a, b) => a.price - b.price);
  const kb = sorted.map((i) => [{ text: i.unavailable ? `❌ ${i.duration} — out of stock` : `${i.duration} — ${nrp(i.price)} · ${usd(i.price, rate)}`, callback_data: i.unavailable ? 'na' : `bd:${i.sku}` }]);
  kb.push([{ text: '⬅ Back', callback_data: 'sp:0' }]);
  return show(chat, mid, `🛒 <b>${esc(row)}</b>\nChoose a duration (price in NRP and $ credit):\n\nYour balance: <b>${esc(both(lk.d.balance, rate))}</b>`, kb);
}

async function findItem(lk, sku) {
  const groups = await groupsFor(lk);
  for (const items of groups.values()) { const i = items.find((x) => x.sku === sku); if (i) return i; }
  return null;
}

async function showConfirm(chat, mid, lk, sku) {
  const item = await findItem(lk, sku); const rate = await getNrpPerUsd();
  if (!item) return show(chat, mid, '❌ This product is no longer available.', [[{ text: '🛒 Shop', callback_data: 'sp:0' }]]);
  if (item.unavailable) return show(chat, mid, `❌ ${esc(item.row)} — ${esc(item.duration)} is out of stock right now.`, [[{ text: '⬅ Back', callback_data: `pr:${shortHash(item.row)}` }]]);
  const bal = Number(lk.d.balance || 0);
  const head = `🧾 <b>${esc(item.row)}</b>\nDuration: <b>${esc(item.duration)}</b>\nPrice: <b>${esc(both(item.price, rate))}</b>\nYour balance: ${esc(both(bal, rate))}`;
  if (bal < item.price) return show(chat, mid, `${head}\n\n❌ Not enough balance. Add ${esc(nrp(Math.ceil(item.price - bal)))} to buy this.`, [[{ text: '💰 Add balance', callback_data: 'dep' }], [{ text: '⬅ Back', callback_data: `pr:${shortHash(item.row)}` }]]);
  return show(chat, mid, `${head}\n\nConfirm your purchase?`, [[{ text: '✅ Confirm buy', callback_data: `by:${sku}` }], [{ text: '⬅ Back', callback_data: `pr:${shortHash(item.row)}` }]]);
}

const buying = new Set();
async function doBuy(chat, mid, tgId, lk, sku, androidId = null) {
  if (buying.has(tgId)) return;
  const item = await findItem(lk, sku);
  if (!item || item.unavailable) return void (await show(chat, mid, '❌ This product is not available right now.', [[{ text: '🛒 Shop', callback_data: 'sp:0' }]]));
  if (item.p.requiresAndroidId && !androidId) {
    await setSession(tgId, { step: 'android', sku });
    return void (await show(chat, mid, `📱 <b>${esc(item.row)} — ${esc(item.duration)}</b>\nThis product needs your <b>Android ID</b>. Send it now (or /cancel).`, null));
  }
  buying.add(tgId);
  try {
    await show(chat, mid, `⏳ <b>Processing your order…</b>\n${esc(item.row)} — ${esc(item.duration)}\nPlease wait, this can take up to a minute.`, null);
    const r = await startCheckoutDirect(lk.uid, lk.d.email || '', { sku, name: lk.d.profileName || '', waNum: lk.d.profilePhone || '', android_id: androidId || undefined });
    if (r.status >= 400 || !r.body?.success) {
      return void (await say(chat, `❌ ${esc(r.body?.error || 'Could not start the purchase.')}`, { reply_markup: { inline_keyboard: [[{ text: '💰 Add balance', callback_data: 'dep' }, { text: '🛒 Shop', callback_data: 'sp:0' }]] } }));
    }
    let job = null;
    for (let i = 0; i < 70; i++) { job = getCheckoutJob(r.body.jobId); if (job?.done) break; await sleep(1500); }
    const rate = await getNrpPerUsd();
    if (job?.done && job.success) {
      await say(chat, `✅ <b>Purchase successful</b>\n${esc(item.row)} — ${esc(item.duration)}\n${LONG}\n🔑 Key:\n<code>${esc(job.key)}</code>\n${LONG}\nPaid: ${esc(both(item.price, rate))}\nNew balance: <b>${esc(both(job.newBalance, rate))}</b>`, { reply_markup: { inline_keyboard: MENU_KB } });
    } else if (job?.done) {
      await say(chat, `❌ ${esc(job.error || 'Purchase failed.')}\nYou were not charged.`, { reply_markup: { inline_keyboard: [[{ text: '🛒 Shop', callback_data: 'sp:0' }]] } });
    } else {
      await say(chat, '⏳ Your order is still processing. Check <b>History</b> in a minute — your key will be there when it is done.', { reply_markup: { inline_keyboard: [[{ text: '📜 History', callback_data: 'his' }]] } });
    }
  } finally { buying.delete(tgId); }
}
async function onAndroid(chat, tgId, s, text, lk) {
  const id = text.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9]{8,40}$/.test(id)) return void (await say(chat, '❌ That is not a valid Android ID. Send it again or /cancel.'));
  await clearSession(tgId);
  return doBuy(chat, null, tgId, lk, s.sku, id);
}

// ───────────────────────── history / settings ─────────────────────────
async function showHistory(chat, mid, lk) {
  const list = (lk.d.purchaseHistory || []).slice(-8).reverse();
  const rate = await getNrpPerUsd();
  const body = list.length
    ? list.map((h, i) => `${i + 1}. <b>${esc(h.row || h.name || 'Key')}</b> — ${esc(h.duration || '')}\n   ${esc(dateNp(h.at))} · ${esc(nrp(h.price))} (${esc(usd(h.price, rate))})\n   <code>${esc(h.key || '—')}</code>`).join('\n\n')
    : 'No purchases yet.';
  return show(chat, mid, `📜 <b>History</b> (last ${list.length || 0})\n${LONG}\n${body}`, [[{ text: '🛒 Shop', callback_data: 'sp:0' }, { text: '⬅ Menu', callback_data: 'menu' }]]);
}
// Account / API / Pi key / Downloads. Secret keys are never posted in chat.
async function showExtra(chat, mid, lk, kind) {
  const site = String(process.env.SITE_URL || 'https://www.srtxcheats.com').replace(/\/+$/, '');
  const d = lk.d;
  const clean = (v) => String(v ?? '').replace(/[<>&]/g, '');
  let text; let url = `${site}/dashboard.php`;
  if (kind === 'acc') {
    text = `👤 <b>Account</b>\nName: ${clean(d.profileName || d.loginName || '-')}\nRole: ${clean(d.role || 'user').toUpperCase()}\nBalance: ${Number(d.balance || 0)}\nKeys bought: ${Number(d.totalKeysBought || 0)}`;
    url = `${site}/profile.php`;
  } else if (kind === 'dl') {
    text = '📥 <b>Downloads</b>\nOpen the store, pick your product and press Download.'; url = `${site}/store.php`;
  } else {
    const c = await db().collection(kind === 'pi' ? 'piClients' : 'apiClients').doc(lk.uid).get();
    text = `${kind === 'pi' ? '🔑 <b>Pi key</b>' : '🔌 <b>API</b>'}\n${c.exists ? `Active key: ${clean(c.data().prefix)}…` : 'No key yet.'}\nCreate or view it on the website.`;
  }
  return show(chat, mid, text, [[{ text: '🌐 Open website', url }], [{ text: '⬅️ Menu', callback_data: 'menu' }]]);
}

async function showSettings(chat, mid, lk) {
  const t = lk.d.telegramStore || {};
  return show(chat, mid, `⚙️ <b>Settings</b>\n${LONG}\n${await profileCard(lk.uid, lk.d)}\n${LONG}\nTelegram: ${t.username ? '@' + esc(t.username) : 'connected'}\nEdit your name / number on the website Profile page.`,
    [[{ text: '🔌 Disconnect', callback_data: 'dc' }], [{ text: '⬅ Menu', callback_data: 'menu' }]]);
}

// ───────────────────────── add balance ─────────────────────────
const ASK_AMOUNT = `Enter amount of deposit\n(min ${QR_MIN_AMOUNT} NRP)`;
async function startDeposit(chat, tgId, lk) {
  await setSession(tgId, { step: 'amount', uid: lk.uid });
  const caption = `Welcome to SRT X CHEATS\n${LONG}\nScan the QR and pay with <b>eSewa</b>.\n${ASK_AMOUNT}`;
  const ok = await sendQr(chat, caption);
  if (!ok) await say(chat, `Welcome to SRT X CHEATS\n(Could not load the QR image right now — open the website → Add Balance → Pay with QR.)\n${LONG}\n${ASK_AMOUNT}`);
}
async function onAmount(chat, tgId, s, text, lk) {
  const digits = text.replace(/[,\s]/g, '').replace(/^(nrp|rs\.?|npr)/i, '');
  const amount = /^\d{1,7}$/.test(digits) ? Number(digits) : NaN;
  if (!Number.isInteger(amount) || amount < QR_MIN_AMOUNT || amount > QR_MAX_AMOUNT) return void (await say(chat, `❌ Send a valid amount (${QR_MIN_AMOUNT} – ${QR_MAX_AMOUNT} NRP), numbers only.\n${ASK_AMOUNT}`));
  await setSession(tgId, { ...s, step: 'tx', amount });
  await say(chat, `Send transaction code\n\nOnly on - <b>Esewa</b>\n${LONG}\nPay current amount: <b>${esc(nrp(amount))}</b>\nWrong amount = no refunds 😕`);
}
async function onTx(chat, tgId, s, text, lk) {
  const raw = text.replace(/\s+/g, '');
  if (!raw) return void (await say(chat, '❌ Send your eSewa transaction code.\n\nOnly on - <b>Esewa</b>'));
  if (!allow(`d:${tgId}`, 8, 10 * 60_000)) return void (await say(chat, '⏳ Too many attempts. Please wait a few minutes.'));
  const r = await createQrTopup({ uid: s.uid || lk.uid, amount: s.amount, txCode: raw, source: 'telegram', extraIndex: { tgChatId: String(chat), tgUserId: tgId, tgVia: 'store' } });
  if (!r.ok) return void (await say(chat, `❌ ${esc(r.error)}`));
  await clearSession(tgId);
  await say(chat, `✅ <b>Request received</b>\nAmount: <b>${esc(nrp(s.amount))}</b>\nTx code: <code>${esc(raw.slice(0, 30))}</code>\n${LONG}\nSent to admin for verification. Your balance will be loaded soon and I will message you here.`);
  if (r.autoRejected) setTimeout(() => { say(chat, `❌ <b>Deposit cancelled</b>\n⚠️ ${esc(r.autoRejected.step.text)}`).catch(() => {}); }, 5000);
}

// ───────────────────────── buttons ─────────────────────────
async function onCallback(cb) {
  const chat = cb.message?.chat?.id, mid = cb.message?.message_id, tgId = String(cb.from?.id || '');
  if (!chat || !tgId || cb.message?.chat?.type !== 'private') return void (await answer(cb.id));
  if (!allow(`c:${tgId}`, 60, 60_000)) return void (await answer(cb.id, 'Too fast, wait a moment'));
  const data = String(cb.data || '');
  if (data === 'noop') return void (await answer(cb.id));
  if (data === 'na') return void (await answer(cb.id, 'Out of stock right now', true));
  const lk = await linkOf(tgId);
  if (!lk) { await answer(cb.id, 'Connect your account first'); return void (await say(chat, WELCOME)); }
  if (blocked(lk.d)) return void (await answer(cb.id, 'Account blocked', true));
  await answer(cb.id);

  if (data.startsWith('x:')) return showExtra(chat, mid, lk, data.slice(2));
  if (data === 'menu') { await clearSession(tgId); return sendMenu(chat, mid, lk.uid, lk.d); }
  if (data === 'shop') return showShop(chat, mid, lk, 0);
  if (data.startsWith('sp:')) return showShop(chat, mid, lk, Number(data.slice(3)) || 0);
  if (data.startsWith('pr:')) return showProduct(chat, mid, lk, data.slice(3));
  if (data.startsWith('bd:')) return showConfirm(chat, mid, lk, data.slice(3));
  if (data.startsWith('by:')) return doBuy(chat, mid, tgId, lk, data.slice(3));
  if (data === 'his') return showHistory(chat, mid, lk);
  if (data === 'set') return showSettings(chat, mid, lk);
  if (data === 'dep') return startDeposit(chat, tgId, lk);
  if (data === 'dc') return show(chat, mid, '🔌 <b>Disconnect this Telegram from your store account?</b>\nYou can connect again any time.', [[{ text: '✅ Yes, disconnect', callback_data: 'dc2' }], [{ text: '⬅ Cancel', callback_data: 'set' }]]);
  if (data === 'dc2') { await unlinkUid(lk.uid); await clearSession(tgId); return show(chat, mid, '🔌 Disconnected. Send /start to connect again.', null); }
}
