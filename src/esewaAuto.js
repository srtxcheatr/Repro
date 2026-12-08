// Auto-verified eSewa (personal account) deposits.
// Flow: user picks amount + types the eSewa name they will pay from -> session (PENDING) -> user pays the QR ->
// YOUR phone (the receiving eSewa account) forwards the "money received" SMS/notification to /api/esewa/incoming ->
// we match amount + sender name (or the Ref code if it is in the remarks) -> balance is credited automatically.
import crypto from 'node:crypto';
import { db } from './firebase.js';
import { depositQuote } from './diamonds.js';
import { QR_MIN_AMOUNT, QR_MAX_AMOUNT, newReqId, resolveRequest, tg, chatIds, buildRequestText, safeEqual, sendRequestToBot } from './topupQr.js';

export const AUTO_METHOD = 'ESEWA_AUTO';
export const AUTO_WINDOW_MS = 30 * 60_000;     // a session can be matched for 30 min
export const EARLY_PAY_MS = 20 * 60_000;       // an SMS that arrived up to 20 min BEFORE the user pressed Pay still counts
export const AUTO_MAX_PENDING = 3;

export const webhookSecret = () => process.env.ESEWA_WEBHOOK_SECRET || '';
export const payInfo = () => ({
  esewaId: process.env.ESEWA_ID || '',
  accountName: process.env.ESEWA_ACCOUNT_NAME || '',
});
export const autoConfigured = () => !!(webhookSecret() && payInfo().esewaId);

// "Mahesh  Rawat." -> "MAHESH RAWAT"; used for both the typed name and the name in the SMS
export const normName = (s) => String(s || '').toUpperCase().replace(/[^A-Z\s]/g, ' ').replace(/\s+/g, ' ').trim();
// word order does not matter ("RAWAT MAHESH" == "MAHESH RAWAT")
export const nameKey = (s) => normName(s).split(' ').filter(Boolean).sort().join(' ');
export const autoKeyOf = (amount, name) => `${Math.round(Number(amount))}|${nameKey(name)}`;
const refOf = (reqId) => 'SRX' + reqId.slice(0, 5).toUpperCase();

// Pull amount / sender name / transaction code out of the forwarded message. eSewa's wording can change,
// so everything is optional except the amount, and the sender can also be sent already split by the forwarder.
export function parseEsewaMessage(text) {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  const out = { raw };
  const amt = raw.match(/(?:Rs\.?|NPR)\s*([\d,]+(?:\.\d+)?)/i) || raw.match(/([\d,]+(?:\.\d+)?)\s*(?:Rs|NPR)/i);
  if (amt) out.amount = Number(amt[1].replace(/,/g, ''));
  const from = raw.match(/\bfrom\s+([A-Za-z][A-Za-z .'-]{1,60}?)(?=\s*(?:\(|\[|,|;|:|\.\s|\.$|\d{7,}|\bon\b|\bwith\b|\bRemarks?\b|\bTxn\b|\bTransaction\b|\bbalance\b|$))/i);
  if (from) out.sender = from[1].trim();
  const tx = raw.match(/\b(1[A-Z0-9]{6})\b/);
  if (tx) out.txnId = tx[1];
  const ref = raw.match(/\bSRX[A-Z0-9]{5}\b/i);
  if (ref) out.ref = ref[0].toUpperCase();
  return out;
}

const ns = (reqId) => db().collection('topupQr').doc(reqId);

export async function createAutoSession({ uid, email = '', amount, diamonds, senderName, ip = '' }) {
  amount = Number(amount);
  if (!Number.isInteger(amount) || amount < QR_MIN_AMOUNT) return { ok: false, status: 400, error: `Minimum top-up is Rs ${QR_MIN_AMOUNT}` };
  if (amount > QR_MAX_AMOUNT) return { ok: false, status: 400, error: 'Amount is too large' };
  const name = normName(senderName);
  if (name.length < 3 || name.length > 60) return { ok: false, status: 400, error: 'Enter the exact eSewa account name you will pay from.' };

  const reqId = newReqId();
  const ref = refOf(reqId);
  const date = new Date().toISOString();
  const userRef = db().collection('users').doc(uid);
  let quote;
  try {
    await db().runTransaction(async (tx) => {
      const u = await tx.get(userRef);
      const d = u.exists ? u.data() : {};
      quote = depositQuote(d.role || 'user', amount, diamonds);
      if (!quote.ok) throw new Error(quote.error);
      const list = Array.isArray(d.topupRequests) ? d.topupRequests : [];
      const cut = Date.now() - AUTO_WINDOW_MS;
      const live = list.filter((t) => t.status === 'PENDING' && t.method === AUTO_METHOD && new Date(t.date).getTime() > cut);
      if (live.length >= AUTO_MAX_PENDING) throw new Error('You already have payments waiting to be checked. Please wait a few minutes or cancel one.');
      const entry = { date, amount, diamonds: quote.diamonds, paymentAccount: 'eSewa (auto)', method: AUTO_METHOD, txCode: `AUTO-${reqId}`, senderName: name, ref, status: 'PENDING', uid, email: email || d.email || '', reqId, ip };
      tx.set(userRef, { topupRequests: [...list, entry] }, { merge: true });
      tx.set(ns(reqId), { uid, kind: 'esewa-auto', txCode: `AUTO-${reqId}`, amount, diamonds: quote.diamonds, status: 'PENDING', createdAt: date, messages: [], senderName: name, ref, autoKey: autoKeyOf(amount, name) });
    });
  } catch (e) { return { ok: false, status: 409, error: e.message }; }

  // the user may have paid a moment before pressing "Pay": claim a waiting, unclaimed SMS
  try {
    const early = await db().collection('esewaIncoming').where('autoKey', '==', autoKeyOf(amount, name)).get();
    const hit = early.docs.map((x) => ({ id: x.id, ...x.data() }))
      .filter((x) => !x.claimed && Date.now() - new Date(x.receivedAt).getTime() < EARLY_PAY_MS)
      .sort((a, b) => new Date(a.receivedAt) - new Date(b.receivedAt))[0];
    if (hit) await claim(reqId, hit.id);
  } catch (e) { console.warn('[esewa-auto] early-match failed:', e?.name || 'error'); }

  return { ok: true, reqId, ref, expiresAt: new Date(Date.now() + AUTO_WINDOW_MS).toISOString(), amount, diamonds: quote.diamonds };
}

// Marks the SMS as used (once) and credits the session through the same code path the admin "Load" button uses.
async function claim(reqId, incomingId) {
  const inRef = db().collection('esewaIncoming').doc(incomingId);
  const got = await db().runTransaction(async (tx) => {
    const s = await tx.get(inRef);
    if (!s.exists) return null;
    const d = s.data();
    if (d.claimed) return null;
    tx.set(inRef, { claimed: true, claimedBy: reqId, claimedAt: new Date().toISOString() }, { merge: true });
    return d;
  });
  if (!got) return { ok: false, reason: 'already used' };
  if (/^1[A-Z0-9]{6}$/.test(incomingId)) {      // also block re-using this eSewa code in the manual "send transaction ID" flow
    await db().collection('topupTx').doc(incomingId).set({ uid: 'auto', reqId, at: new Date().toISOString() }, { merge: true }).catch(() => {});
  }
  const r = await resolveRequest(reqId, 'load', 'esewa-auto');
  if (!r.ok) {   // session was cancelled/expired meanwhile: hand the money back to the pool so an admin can see it
    await inRef.set({ claimed: false, claimedBy: '', note: `claim failed: ${r.reason}` }, { merge: true });
    return r;
  }
  announce(reqId, r).catch(() => {});
  return r;
}

async function announce(reqId, r) {
  const idx = (await ns(reqId).get()).data() || {};
  const u = (await db().collection('users').doc(r.uid).get()).data() || {};
  const text = buildRequestText({ name: u.profileName, uid: r.uid, email: u.email, phone: u.profilePhone, balance: r.after, amount: r.paid, diamonds: r.amount, txCode: idx.txCode, date: new Date().toISOString(), ip: '' }, '<b>✅ AUTO-VERIFIED via eSewa — balance already loaded</b>');
  await Promise.all(chatIds().map((chat_id) => tg('sendMessage', { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true })));
}

// Called by the webhook for every "money received" message from the receiving phone.
export async function handleIncoming(body) {
  const parsed = parseEsewaMessage(body.text ?? body.message ?? body.body ?? body.sms ?? '');
  const amount = Number(body.amount ?? parsed.amount);
  const sender = String(body.sender ?? body.from ?? parsed.sender ?? '');
  const txnId = String(body.txnId ?? body.txn ?? parsed.txnId ?? '').toUpperCase().trim();
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, reason: 'no amount found' };

  const id = /^[A-Z0-9]{6,20}$/.test(txnId) ? txnId : 'h' + crypto.createHash('sha1').update(parsed.raw || JSON.stringify(body)).digest('hex').slice(0, 20);
  const inRef = db().collection('esewaIncoming').doc(id);
  const receivedAt = new Date().toISOString();
  const fresh = await db().runTransaction(async (tx) => {
    const s = await tx.get(inRef);
    if (s.exists) return false;
    tx.set(inRef, { amount, sender: normName(sender), autoKey: autoKeyOf(amount, sender), ref: parsed.ref || '', raw: String(parsed.raw || '').slice(0, 300), receivedAt, claimed: false });
    return true;
  });
  if (!fresh) return { ok: true, result: 'duplicate' };

  // candidates: same Ref in the remarks (strongest) or same amount + sender name
  const byRef = parsed.ref ? await db().collection('topupQr').where('ref', '==', parsed.ref).get() : { docs: [] };
  const byName = sender ? await db().collection('topupQr').where('autoKey', '==', autoKeyOf(amount, sender)).get() : { docs: [] };
  const seen = new Map();
  for (const x of [...byRef.docs, ...byName.docs]) {
    const d = x.data();
    const rid = x.id || d.reqId;
    if (d.kind !== 'esewa-auto' || d.status !== 'PENDING' || Number(d.amount) !== Math.round(amount)) continue;
    if (Date.now() - new Date(d.createdAt).getTime() > AUTO_WINDOW_MS) continue;
    seen.set(rid, d);
  }
  const ids = [...seen.keys()];
  if (ids.length === 1) { const r = await claim(ids[0], id); return { ok: true, result: r.ok ? 'credited' : 'claim-failed' }; }
  if (ids.length > 1) {   // two people waiting for the same amount + name: never guess with money, let an admin decide
    await Promise.all(ids.map(async (rid) => { const d = seen.get(rid); const u = (await db().collection('users').doc(d.uid).get()).data() || {};
      await sendRequestToBot(rid, { name: u.profileName || '', uid: d.uid, email: u.email, phone: u.profilePhone, balance: Number(u.balance || 0), amount: d.amount, diamonds: d.diamonds, txCode: id, date: receivedAt, ip: '', footer: '<b>⚠️ AUTO-VERIFY AMBIGUOUS</b> - several users match this payment, check before loading' }); }));
    return { ok: true, result: 'ambiguous' };
  }
  return { ok: true, result: 'unmatched' };   // stays unclaimed; matched later if the user presses Pay within EARLY_PAY_MS
}

export async function sessionStatus(uid, reqId) {
  const snap = await db().collection('users').doc(uid).get();
  const d = snap.exists ? snap.data() : {};
  const r = (d.topupRequests || []).find((x) => x.reqId === reqId && x.method === AUTO_METHOD);
  if (!r) return { ok: false, status: 404, error: 'Payment not found' };
  let status = r.status;
  if (status === 'PENDING' && Date.now() - new Date(r.date).getTime() > AUTO_WINDOW_MS) status = 'EXPIRED';
  return { ok: true, status, balance: Number(d.balance || 0), credited: Number(r.diamonds ?? r.amount ?? 0) };
}

export async function cancelSession(uid, reqId) {
  const userRef = db().collection('users').doc(uid);
  const now = new Date().toISOString();
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    const d = snap.exists ? snap.data() : {};
    const list = Array.isArray(d.topupRequests) ? d.topupRequests : [];
    const i = list.findIndex((x) => x.reqId === reqId && x.method === AUTO_METHOD);
    if (i < 0) return { ok: false, status: 404, error: 'Payment not found' };
    if (list[i].status !== 'PENDING') return { ok: true, status: list[i].status };   // already credited: do not touch
    const next = [...list]; next[i] = { ...list[i], status: 'CANCELLED', reviewedAt: now, reviewedBy: 'user' };
    tx.set(userRef, { topupRequests: next }, { merge: true });
    tx.set(ns(reqId), { status: 'CANCELLED', resolvedAt: now }, { merge: true });
    return { ok: true, status: 'CANCELLED' };
  });
}
export { safeEqual };
