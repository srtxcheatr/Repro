import { takeKeySlot, limitText } from './keyLimits.js';
// Everything the store bot does inside the chat: account, name, key reset, API, Pi key, downloads.
import { db } from './firebase.js';
import { callReset, getProviders, dailyCap, reserve, refund, ownedKeys, maskKey } from './keyReset.js';
import { generateCredentials, generatePiCredentials, getApiSettings, encryptSecret, decryptSecret } from './apiClients.js';
import { isResellerTier } from './proTier.js';
import { assertUnlocked } from './profileRules.js';
import { getPublicPage } from './downloadPages.js';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const BACK = [{ text: '⬅️ Menu', callback_data: 'menu' }];
const base = () => String(process.env.PUBLIC_BACKEND_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
const rowsOf = (d) => [...new Set(ownedKeys(d).map((k) => k.row || k.name).filter(Boolean))].slice(0, 30);

function example(kind, c) {
  const url = `${base()}/api/${kind === 'pi' ? 'pi' : 'reseller'}/v1`;
  const code = kind === 'pi'
    ? `const r = await fetch("${url}", {\n  method: "POST",\n  headers: { "Content-Type": "application/json", "x-pi-key": "${c.key}" },\n  body: JSON.stringify({ action: "products" })\n});\nconsole.log(await r.json());`
    : `const r = await fetch("${url}", {\n  method: "POST",\n  headers: { "Content-Type": "application/json", "x-api-key": "${c.key}", "x-master-key": "${c.master}" },\n  body: JSON.stringify({ action: "balance" })\n});\nconsole.log(await r.json());\n// list:  { action: "products" }\n// buy:   { action: "buy", product_id: "ID_FROM_LIST", quantity: 1 }`;
  return `<b>Example (Node.js)</b>\n<pre>${esc(code)}</pre>`;
}

async function keys(uid, d, kind, make) {
  const ref = db().collection(kind === 'pi' ? 'piClients' : 'apiClients').doc(uid);
  if (make) {
    if ((await ref.get()).data()?.disabled) return { disabled: true };
    if (!(await takeKeySlot(uid, kind))) return { limited: true };
    const n = kind === 'pi' ? generatePiCredentials() : generateCredentials();
    const fields = kind === 'pi' ? { piKeyHash: n.piKeyHash, piKeyEnc: encryptSecret(n.piKey) }
      : { apiKeyHash: n.apiKeyHash, masterKeyHash: n.masterKeyHash, apiKeyEnc: encryptSecret(n.apiKey), masterKeyEnc: encryptSecret(n.masterKey) };
    await db().runTransaction(async (tx) => {
      const old = (await tx.get(ref)).data();
      if (old?.disabled) return;
      tx.set(ref, { uid, email: d.email || '', prefix: n.prefix, ...fields, createdAt: old?.createdAt || Date.now(), regeneratedAt: old ? Date.now() : null, lastUsedAt: null, disabled: false });
    });
    // shown from the fresh values, so it works even if key reveal is not configured
    const saved = (await ref.get()).data();
    if (saved?.disabled) return { disabled: true };
    return { key: kind === 'pi' ? n.piKey : n.apiKey, master: n.masterKey };
  }
  const c = (await ref.get()).data();
  if (!c) return null;
  if (c.limited) return show(limitText(kind), [BACK]);
  if (c.disabled) return { disabled: true };
  try { return { key: decryptSecret(kind === 'pi' ? c.piKeyEnc : c.apiKeyEnc), master: kind === 'pi' ? '' : decryptSecret(c.masterKeyEnc) }; }
  catch { return { hidden: true }; }
}

async function doReset({ uid, d, key, providerId }) {
  const cap = dailyCap(d.role || 'user');
  if (!(await reserve(uid, cap))) return `❌ You used all ${cap} resets for today.`;
  let ok = false, msg = '';
  try { const r = await callReset({ action: 'reset_key', provider_id: String(providerId), key }); ok = r.status === 'success'; msg = String(r.msg || '').slice(0, 160); }
  catch (e) { msg = 'Reset service did not answer.'; }
  db().collection('keyResetLogs').add({ uid, email: d.email || '', role: d.role || 'user', key: maskKey(key), providerId, ok, msg, at: Date.now() }).catch(() => {});
  if (!ok) { await refund(uid); return `❌ ${esc(msg || 'Reset failed.')}`; }
  return `✅ ${esc(msg || 'Key reset successfully')}`;
}

// action: acc | name | reset | r:<providerId> | api | pi | mk:api | mk:pi | dl | d:<n>
export async function extra(ctx, action) {
  const { uid, d, show, setSession, session, clearSession, isPrivate } = ctx;
  const role = d.role || 'user';
  if (!isPrivate) return show('Open a private chat with the bot for this.');
  if (action === 'acc') return show(`👤 <b>Account</b>\nName: ${esc(d.profileName || '-')}\nEmail: ${esc(d.email || '-')}\nRole: ${esc(role.toUpperCase())}\nBalance: ${Number(d.balance || 0)}\nKeys bought: ${Number(d.totalKeysBought || 0)}\nUID: <code>${esc(uid)}</code>`, [[{ text: '✏️ Change name', callback_data: 'x:name' }], BACK]);
  if (action === 'name') { await setSession({ step: 'x_name' }); return show('✏️ Send your new name (2–40 characters), or /cancel.'); }
  if (action === 'reset' || action.startsWith('reset:')) {
    await clearSession();
    const all = await getProviders(); const page = Number(action.split(':')[1]) || 0;
    const btns = all.slice(page * 40, page * 40 + 40).map((p) => ({ text: String(p.name), callback_data: `x:r:${p.id}` }));
    const grid = []; for (let i = 0; i < btns.length; i += 2) grid.push(btns.slice(i, i + 2));
    const nav = [];
    if (page > 0) nav.push({ text: '◀️ Previous', callback_data: `x:reset:${page - 1}` });
    if (all.length > (page + 1) * 40) nav.push({ text: 'Next ▶️', callback_data: `x:reset:${page + 1}` });
    return show(all.length ? '🗝️ Choose the product:' : 'The reset list is not available right now.', [...grid, ...(nav.length ? [nav] : []), BACK]);
  }
  if (action === 'dl') {
    const rows = rowsOf(d);
    return show(rows.length ? '📥 Choose a product:' : 'You have not bought any key yet.', [...rows.map((r, i) => [{ text: r, callback_data: `x:d:${i}` }]), BACK]);
  }
  if (action.startsWith('r:')) {
    const p = (await getProviders()).find((x) => String(x.id) === action.slice(2));
    if (!p) return extra(ctx, 'reset');
    await setSession({ step: 'x_key', providerId: Number(p.id) });
    return show(`Send the <b>${esc(p.name)}</b> key now 🗝️`, [BACK]);
  }
  if (action.startsWith('d:')) {
    const row = rowsOf(d)[Number(action.slice(2))]; const page = row ? await getPublicPage(row) : null;
    const v = (page?.versions || []).filter((x) => /^https?:\/\//.test(x.url || ''));
    return show(v.length ? `📥 <b>${esc(row)}</b>\n\n${v.map((x) => `<b>${esc(x.title)}</b>\n${esc(x.description)}`).join('\n\n')}` : 'No download file has been added for this product yet.', [...v.map((x, i) => [{ text: `⬇️ ${x.title || 'Download ' + (i + 1)}`, url: x.url }]), BACK]);
  }
  const make = action.startsWith('mk:'); const kind = make ? action.slice(3) : action;
  if (!isResellerTier(role)) return show('🔌 API and Pi key are for Reseller and Pro accounts.', [BACK]);
  if (!(await getApiSettings()).enabled) return show('The API is temporarily offline.', [BACK]);
  const c = await keys(uid, d, kind, make);
  const title = kind === 'pi' ? '🔑 <b>Pi key</b>' : '🔌 <b>API</b>';
  const btn = [[{ text: c ? '♻️ New key (old one stops working)' : '➕ Make key', callback_data: `x:mk:${kind}` }], BACK];
  if (!c) return show(`${title}\nNo key yet.`, btn);
  if (c.disabled) return show('This API access is disabled. Contact support.', [BACK]);
  if (c.hidden) return show(`${title}\nThe saved key cannot be displayed. Make a new one.`, btn);
  return show(`${title}\n${kind === 'pi' ? 'Pi key' : 'API key'}: <code>${esc(c.key)}</code>${kind === 'pi' ? '' : `\nMaster key: <code>${esc(c.master)}</code>`}\n⚠️ Never share this.\n\n${example(kind, c)}`, btn);
}

// text typed while the bot is waiting for a name or a key
export async function extraText(ctx, s, text) {
  const { uid, d, show, setSession, clearSession } = ctx;
  if (s.step === 'x_name') {
    const name = text.trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 40 || /[<>]/.test(name)) return show('Send a name with 2–40 characters.');
    const ref = db().collection('users').doc(uid);
    try {
      await db().runTransaction(async (tx) => {
        const cur = (await tx.get(ref)).data() || {};
        const now = Date.now(); const up = { profileName: name, name };
        if (cur.profileName && cur.profileName !== name) { assertUnlocked(cur, 'name', now); up.profileChangeAt = { ...(cur.profileChangeAt || {}), name: now }; }
        tx.set(ref, up, { merge: true });
      });
    } catch (e) { await clearSession(); return show(`❌ ${esc(e.message)}`, [BACK]); }
    await clearSession(); return show('✅ Name changed.', [BACK]);
  }
  const key = text.trim();
  if (!/^[A-Za-z0-9_\-:.]{6,120}$/.test(key)) return show('❌ That does not look like a key. Send it again, or /cancel.');
  await clearSession();
  return show(await doReset({ uid, d, key, providerId: s.providerId }), [[{ text: '🗝️ Reset another', callback_data: 'x:reset' }], BACK]);
}
