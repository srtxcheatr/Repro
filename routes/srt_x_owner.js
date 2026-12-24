import { sendNotification } from '../src/notify.js';
import { salesLast24h } from '../src/autoPrice.js';
// src by SRT X CHEATS. Copy right SRT X CHEATS
import express from 'express';
import crypto from 'crypto';
import { asyncHandler } from '../src/asyncHandler.js';
import { db, requireAdmin, adminCors } from '../src/firebase.js';
// src by SRT X CHEATS. Copy right SRT X CHEATS
import { rateLimit } from '../src/security.js';
import { cachedLoader } from '../src/cache.js';
import { CATALOG, CATALOG_RESELLER, CATALOG_PRO, getMaintenanceOverrides, invalidateMaintenanceCache, getLiveCatalog, invalidateCustomProductCache, findCustomProductFresh, getCustomProductRaw, deleteCustomProduct, invalidateWhatsappProductCache, getWhatsappProductRaw, deleteWhatsappProduct, invalidateShopSrcProductCache, getShopSrcProductRaw, deleteShopSrcProduct } from '../src/srt_storage_product.js';
import { parseFeatures, DEFAULT_FEATURES, STAGES, stageFields, timeline } from '../src/shopSrc.js';
import { telegramNotify, telegramFormat, esc } from '../src/telegram.js';
import admin from 'firebase-admin';
// src by SRT X CHEATS. Copy right SRT X CHEATS
import { notifyBalanceChange } from '../src/balanceAlerts.js';
import { normDuration, apiLabel, API_DURATION_RE, findLabelConflict } from '../src/apiMatch.js';
import { loadPidProducts } from '../src/resellerApiCatalog.js';
import { getApiSettings, setApiEnabled } from '../src/apiClients.js';
import { invalidateUserDoc, invalidateAllUserDocs } from '../src/userCache.js';
// src by SRT X CHEATS. Copy right SRT X CHEATS
import { announcementCache, announcementListCache, policyCache, leaderboardCache } from '../src/sharedCaches.js';
import { getDirectory, getStats, getRankings } from '../src/adminDirectory.js';
import { getStock, setStock, addStock } from '../src/gloryStock.js';
import { activeBan, makeBan, BAN_DURATIONS } from '../src/ban.js';
import { normalizeUrlField, RuleError } from '../src/profileRules.js';
// src by SRT X CHEATS. Copy right SRT X CHEATS
import { listBots, createBot, updateBot, deleteBot } from '../src/leaderboardBots.js';
import { getNrpPerUsd, setNrpPerUsd } from '../src/currency.js';
import { ROLES, depositUpdate, roleChangeUpdate, proPublicState } from '../src/proTier.js';
import { announceProActivated } from '../src/proReseller.js';
import { uploadImage } from '../src/imgbb.js';
import { botStatus, saveBotToken, setBotEnabled, removeBot } from '../src/storeBot.js';
import { fetchPriceList, flatRows, getConfig as getPriceCfg, saveConfig as savePriceCfg, syncNow as syncPricesNow, readSyncState as readPriceSync, buildStoreDocs, tagsFromDevice, clearAutoStock, clearProviderDown, loadProviderDown } from '../src/providerPricing.js';
import { createManagedAccount, resetPassword, setLoginDisabled } from '../src/managedAccounts.js';
import { MAX_KEYS_PER_ADD, cleanKeys, addKeys, listKeys, removeKey, deleteAllKeys } from '../src/stockKeys.js';

const router = express.Router();
// src by SRT X CHEATS. Copy right SRT X CHEATS
router.use(adminCors);
router.use(rateLimit({ windowMs: 60_000, max: 90, name: 'admin' }));
router.use(requireAdmin);

const EMPTY_USER = (uid, email = '') => ({
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  success: true, uid, found: false,
  balance: 0, email, adminLog: [], purchases: [],
  topupRequests: [], requestStatus: 'Active', adminMessage: '',
  profileName: '', profilePhone: '', role: 'user',
});
// src by SRT X CHEATS. Copy right SRT X CHEATS

router.get('/lookup', asyncHandler(async (req, res) => {
  const uidParam = String(req.query.uid || '').trim();
  const emailParam = String(req.query.email || '').trim();
  if (!uidParam && !emailParam) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    return res.status(400).json({ success: false, error: 'Provide a uid or email' });
  }

  let uid = uidParam;
  let snap;
// src by SRT X CHEATS. Copy right SRT X CHEATS

  if (uid) {
    snap = await db().collection('users').doc(uid).get();
  } else {
    const q = await db().collection('users').where('email', '==', emailParam).limit(1).get();
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    if (q.empty) return res.json(EMPTY_USER('', emailParam));
    snap = q.docs[0];
    uid = snap.id;
  }

  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (!snap.exists) return res.json(EMPTY_USER(uid));

  const data = snap.data();
  res.json({
    success: true, uid, found: true,
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    balance: Number(data.balance || 0),
    email: data.email || '',
    adminLog: [...(data.adminLog || [])].reverse().slice(0, 50),
    purchases: [...(data.purchaseHistory || [])].reverse().slice(0, 50),
    topupRequests: [...(data.topupRequests || [])].reverse().slice(0, 50),
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    fakePaymentStrikes: Number(data.fakePayment?.count || 0),
    requestStatus: data.requestStatus || 'Active',
    adminMessage: data.adminMessage || '',
    profileName: data.profileName || '',
    profilePhone: data.profilePhone || '',
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    role: data.role || 'user',
    proReseller: proPublicState(data),
    ban: activeBan(data),
  });
}));
// src by SRT X CHEATS. Copy right SRT X CHEATS

router.post('/set-role', asyncHandler(async (req, res) => {
  const uid = String(req.body?.uid || '').trim();
  const role = String(req.body?.role || '').trim();

  if (!uid) return res.status(400).json({ success: false, error: 'Provide a uid' });
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (!ROLES.includes(role)) {
    return res.status(400).json({ success: false, error: 'role must be "user", "reseller" or "pro_reseller"' });
  }

  const userRef = db().collection('users').doc(uid);
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const snap = await userRef.get();
  if (!snap.exists) {
    return res.status(404).json({ success: false, error: 'No user found with that uid' });
  }

  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const upd = roleChangeUpdate(snap.data(), role, 'admin-panel');
  await userRef.set({ ...upd.fields, adminLog: [...(snap.data().adminLog || []), ...upd.log] }, { merge: true });
  invalidateUserDoc(uid, { history: false });
  res.json({ success: true, uid, role });
}));
// src by SRT X CHEATS. Copy right SRT X CHEATS

router.post('/adjust-balance', asyncHandler(async (req, res) => {
  const uid = String(req.body?.uid || '').trim();
  const amount = Math.round(Number(req.body?.amount) * 100) / 100;
  const direction = String(req.body?.direction || 'add');
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const note = String(req.body?.note || '').trim();

  if (!uid) return res.status(400).json({ success: false, error: 'Provide a uid' });
  if (!amount || amount <= 0) return res.status(400).json({ success: false, error: 'Enter a valid amount' });
  if (!['add', 'deduct'].includes(direction)) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    return res.status(400).json({ success: false, error: 'direction must be "add" or "deduct"' });
  }

  const userRef = db().collection('users').doc(uid);
  try {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    let beforeBalance = 0;
    let userEmail = '';
    let proAct = null;
    let proFields = {};
    const newBalance = await db().runTransaction(async (tx) => {
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      const snap = await tx.get(userRef);
      const current = snap.exists ? Number(snap.data().balance || 0) : 0;
      const delta = direction === 'add' ? amount : -amount;
      const updated = Math.round((current + delta) * 100) / 100;
      if (updated < 0) throw new Error('That would take the balance negative');
// src by SRT X CHEATS. Copy right SRT X CHEATS

      const log = snap.exists ? (snap.data().adminLog || []) : [];
      log.push({ delta, note, resultingBalance: updated, at: new Date().toISOString() });

      const pro = snap.exists && delta > 0 ? depositUpdate(snap.data(), delta, updated) : { fields: {}, log: [], activated: false };
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      log.push(...pro.log);
      proAct = pro.activated ? { name: snap.data().profileName, deposited: pro.fields.proReseller.depositSinceApproval } : null;
      proFields = pro.fields;

      tx.set(userRef, { balance: updated, adminLog: log, ...pro.fields }, { merge: true });
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      beforeBalance = current;
      userEmail = snap.exists ? (snap.data().email || '') : '';
      return updated;
    });
    invalidateUserDoc(uid, Object.keys(proFields).length ? { history: false } : { history: false, balance: newBalance });
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    res.json({ success: true, newBalance, proActivated: !!proAct });
    if (proAct) announceProActivated({ uid, email: userEmail, ...proAct });

    notifyBalanceChange({
      actor: 'ADMIN', kind: direction === 'add' ? 'load' : 'deduct',
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      uid, email: userEmail, amount, before: beforeBalance, after: newBalance, note,
    });
  } catch (e) {
    res.status(400).json({ success: false, error: e.message });
  }
// src by SRT X CHEATS. Copy right SRT X CHEATS
}));

router.post('/set-status', asyncHandler(async (req, res) => {
  const uid = String(req.body?.uid || '').trim();
  if (!uid) return res.status(400).json({ success: false, error: 'Provide a uid' });
// src by SRT X CHEATS. Copy right SRT X CHEATS

  const allowed = ['Active', 'Pending', 'Rejected', 'Banned'];
  const update = {};

  if (Object.prototype.hasOwnProperty.call(req.body, 'requestStatus')) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    if (!allowed.includes(req.body.requestStatus)) {
      return res.status(400).json({ success: false, error: `requestStatus must be one of: ${allowed.join(', ')}` });
    }
    update.requestStatus = req.body.requestStatus;
  }
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (Object.prototype.hasOwnProperty.call(req.body, 'adminMessage')) {
    update.adminMessage = String(req.body.adminMessage);
  }
  if (Object.keys(update).length === 0) {
    return res.status(400).json({ success: false, error: 'Nothing to update' });
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  }

  await db().collection('users').doc(uid).set(update, { merge: true });
  invalidateUserDoc(uid, { history: false });
  res.json({ success: true });
// src by SRT X CHEATS. Copy right SRT X CHEATS
}));

router.post('/topup-review', asyncHandler(async (req, res) => {
  const uid = String(req.body?.uid || '').trim();
  const txCode = String(req.body?.txCode || '').trim().toUpperCase();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const action = String(req.body?.action || '');

  if (!uid || !txCode) return res.status(400).json({ success: false, error: 'Provide uid and txCode' });
  if (!['approve', 'reject'].includes(action)) {
    return res.status(400).json({ success: false, error: 'action must be "approve" or "reject"' });
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  }

  const userRef = db().collection('users').doc(uid);
  let approvedAmount = 0;
  let proAct = null;
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  try {
    const newBalance = await db().runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists) throw new Error('User not found');
      const data = snap.data();
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      const requests = data.topupRequests || [];

      let found = false;
      let amount = 0;
      const updatedRequests = requests.map((r) => {
        // src by SRT X CHEATS. Copy right SRT X CHEATS
        if (!found && r.txCode === txCode && r.status === 'PENDING') {
          found = true;
          amount = Number(r.amount || 0);
          approvedAmount = amount;
          return { ...r, status: action === 'approve' ? 'APPROVED' : 'REJECTED', reviewedAt: new Date().toISOString() };
        // src by SRT X CHEATS. Copy right SRT X CHEATS
        }
        return r;
      });

      if (!found) throw new Error('No matching PENDING request with that transaction code');
// src by SRT X CHEATS. Copy right SRT X CHEATS

      const update = { topupRequests: updatedRequests };
      let balance = Number(data.balance || 0);

      if (action === 'approve') {
        // src by SRT X CHEATS. Copy right SRT X CHEATS
        balance += amount;
        const log = data.adminLog || [];
        log.push({
          delta: amount, note: `Top-up approved (txCode: ${txCode})`,
          resultingBalance: balance, at: new Date().toISOString(),
        // src by SRT X CHEATS. Copy right SRT X CHEATS
        });
        const pro = depositUpdate(data, amount, balance);
        log.push(...pro.log);
        Object.assign(update, pro.fields);
        proAct = pro.activated ? { name: data.profileName, email: data.email, deposited: pro.fields.proReseller.depositSinceApproval } : null;
        // src by SRT X CHEATS. Copy right SRT X CHEATS
        update.balance = balance;
        update.adminLog = log;
      }

      tx.set(userRef, update, { merge: true });
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      return balance;
    });
    invalidateUserDoc(uid, { history: false });
    res.json({ success: true, newBalance, proActivated: !!proAct });
    if (proAct) announceProActivated({ uid, ...proAct });
    sendNotification(action === 'approve'
      ? { uid, type: 'announcement', title: '✅ Balance approved', message: `💎 ${approvedAmount} was added to your balance. New balance: 💎 ${newBalance}.` }
      : { uid, type: 'warning', title: '❌ Payment rejected', message: `Your top-up request (code ${txCode}) was rejected. Contact support if you already paid.` }
    ).catch((e) => console.error('[notify]', e.message));
    if (action === 'approve') {
      notifyBalanceChange({
        actor: 'ADMIN', kind: 'load', title: 'TOP-UP APPROVED',
        uid, amount: approvedAmount, before: newBalance - approvedAmount, after: newBalance,
        note: `TX code: ${txCode}`,
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      });
    } else {
      telegramNotify(telegramFormat('Balance Load Rejected', { username: uid, product: 'SRT X CHEATS (OWNER)', price: 0, uid, status: 'failed', others: `TX code: ${txCode}` }), 'balance');
    }
  } catch (e) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    res.status(400).json({ success: false, error: e.message });
  }
}));

router.post('/backfill-stats', asyncHandler(async (req, res) => {
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const snap = await db().collection('users').get();
  let updated = 0;
  const batchSize = 400;
  let batch = db().batch();
  let inBatch = 0;
// src by SRT X CHEATS. Copy right SRT X CHEATS

  for (const doc of snap.docs) {
    const history = doc.data().purchaseHistory || [];
    const totalKeysBought = history.length;
    const totalSpent = history.reduce((sum, h) => sum + (Number(h.price) || 0), 0);
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    batch.set(doc.ref, { totalKeysBought, totalSpent }, { merge: true });
    inBatch++;
    updated++;
    if (inBatch >= batchSize) {
      await batch.commit();
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      batch = db().batch();
      inBatch = 0;
    }
  }
  if (inBatch > 0) await batch.commit();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  invalidateAllUserDocs();
  leaderboardCache.invalidate();

  res.json({ success: true, usersUpdated: updated });
}));
// src by SRT X CHEATS. Copy right SRT X CHEATS

router.get('/products', asyncHandler(async (req, res) => {
  const [overrides, liveCatalog] = await Promise.all([getMaintenanceOverrides(), getLiveCatalog('user')]);
  const skus = Object.keys(liveCatalog).filter((sku) => !['whatsapp', 'shopsrc'].includes(liveCatalog[sku].type));

  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const labelCount = {};
  for (const sku of skus) {
    const k = `${String(liveCatalog[sku].pid ?? '').trim()}|${normDuration(apiLabel(liveCatalog[sku]))}`;
    labelCount[k] = (labelCount[k] || 0) + 1;
  }
// src by SRT X CHEATS. Copy right SRT X CHEATS

  const products = skus.map((sku) => {
    const p = liveCatalog[sku];
    const pr = CATALOG_RESELLER[sku] || p;
    const o = overrides[sku];
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const maintenance = o ? !!o.maintenance : !!p.maintenance;
    const maintenanceMessage = maintenance
      ? (o?.maintenanceMessage || p.maintenanceMessage || 'This product is temporarily under maintenance.')
      : null;
    const outOfStock = !!p.outOfStock;
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const outOfStockMessage = outOfStock ? (p.outOfStockMessage || 'Out of stock — check back soon.') : null;
    return {
      sku, pid: p.pid, row: p.row, name: p.name, duration: p.duration, image: p.image,
      price: p.price, priceReseller: CATALOG[sku] ? pr.price : (p.priceReseller ?? p.price),
      priceProReseller: CATALOG[sku] ? (CATALOG_PRO[sku]?.price ?? o?.priceProReseller ?? pr.price) : (p.priceProReseller ?? p.priceReseller ?? p.price),
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      downloadLink: p.downloadLink || '',
      tags: Array.isArray(p.tags) ? p.tags : [],
      apiDuration: p.apiDuration || '', apiLabel: apiLabel(p),
      apiConflict: labelCount[`${String(p.pid ?? '').trim()}|${normDuration(apiLabel(p))}`] > 1,
      maintenance, maintenanceMessage, outOfStock, outOfStockMessage,
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      custom: !CATALOG[sku],
      stockMode: p.stockMode === true, stock: p.stockMode === true ? Math.max(0, Number(p.stock) || 0) : undefined,
    };
  });

  res.json({ success: true, products });
// src by SRT X CHEATS. Copy right SRT X CHEATS
}));

router.post('/products/:sku/maintenance', asyncHandler(async (req, res) => {
  const sku = String(req.params.sku || '').trim();
  const liveCatalog = await getLiveCatalog('user');
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (!CATALOG[sku] && !liveCatalog[sku]) {
    return res.status(404).json({ success: false, error: 'Unknown sku' });
  }

  const maintenance = !!req.body?.maintenance;
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const message = String(req.body?.message || '').trim();
  if (message.length > 300) return res.status(400).json({ success: false, error: 'Keep the message under 300 characters' });

  await db().collection('productStatus').doc(sku).set({
    maintenance,
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    maintenanceMessage: maintenance ? (message || 'This product is temporarily under maintenance.') : null,
    updatedAt: Date.now(),
  }, { merge: true });

  invalidateMaintenanceCache();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  res.json({ success: true, sku, maintenance });
}));

router.post('/products/:sku/out-of-stock', asyncHandler(async (req, res) => {
  const sku = String(req.params.sku || '').trim();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (!CATALOG[sku] && !(await findCustomProductFresh(sku))) {
    return res.status(404).json({ success: false, error: 'Unknown sku' });
  }

  const outOfStock = !!req.body?.outOfStock;
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const message = String(req.body?.message || '').trim();
  if (message.length > 300) return res.status(400).json({ success: false, error: 'Keep the message under 300 characters' });

  await db().collection('productStatus').doc(sku).set({
    outOfStock,
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    outOfStockUntil: null,
    outOfStockMessage: outOfStock ? (message || 'Out of stock — check back soon.') : null,
    updatedAt: Date.now(),
  }, { merge: true });

  invalidateMaintenanceCache();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  res.json({ success: true, sku, outOfStock });
}));

const VALID_TAGS = ['NONROOT', 'ROOT', 'IOS', 'PC'];

// src by SRT X CHEATS. Copy right SRT X CHEATS
function normalizeTags(input) {
  const arr = Array.isArray(input) ? input : [];
  return [...new Set(arr.map((t) => String(t || '').trim().toUpperCase()))].filter((t) => VALID_TAGS.includes(t));
}

// src by SRT X CHEATS. Copy right SRT X CHEATS
router.post('/products/create', asyncHandler(async (req, res) => {
  const image = String(req.body?.image || '').trim();
  const row = String(req.body?.row || '').trim();
  const pid = String(req.body?.pid || '').trim();
  const tags = normalizeTags(req.body?.tags);
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const durations = Array.isArray(req.body?.durations) ? req.body.durations : [];

  if (!image) return res.status(400).json({ success: false, error: 'Image link is required' });
  if (!row) return res.status(400).json({ success: false, error: 'Product full name is required' });
  if (!pid) return res.status(400).json({ success: false, error: 'Pid is required' });
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (!tags.length) return res.status(400).json({ success: false, error: `Select at least one tag (${VALID_TAGS.join(', ')})` });
  if (!durations.length) return res.status(400).json({ success: false, error: 'Add at least one duration + price' });
  if (durations.length > 20) return res.status(400).json({ success: false, error: 'Too many durations in one go — split it up' });

  let downloadLink;
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  try {
    downloadLink = normalizeUrlField(req.body?.downloadLink, 'Download link', { maxLen: 500 });
  } catch (e) {
    if (e instanceof RuleError) return res.status(e.status).json({ success: false, error: e.message });
    throw e;
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  }

  const existingForPid = await loadPidProducts(pid);
  const seenLabels = new Set();
  for (let i = 0; i < durations.length; i++) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const d = durations[i];
    const apiDur = String(d?.apiDuration || '').trim();
    if (apiDur && !API_DURATION_RE.test(apiDur)) {
      return res.status(400).json({ success: false, error: `Duration #${i + 1}: API duration may only use letters, numbers, spaces and _ . + - (max 40 characters)` });
    }
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const label = apiDur || String(d?.duration || '').trim();
    const norm = normDuration(label);
    if (norm && seenLabels.has(norm)) {
      return res.status(400).json({ success: false, error: `Duration #${i + 1}: "${label}" is the same API duration as another row in this product — each duration needs a different one` });
    }
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    seenLabels.add(norm);
    const clash = findLabelConflict(existingForPid, pid, label);
    if (clash) {
      return res.status(400).json({ success: false, error: `Duration #${i + 1}: pid ${pid} already has "${apiLabel(clash)}" (${clash.name}). The reseller API couldn't tell them apart — set a different API duration.` });
    }
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  }

  const batch = db().batch();
  const created = [];

  // src by SRT X CHEATS. Copy right SRT X CHEATS
  for (let i = 0; i < durations.length; i++) {
    const d = durations[i];
    const name = String(d?.name || '').trim();
    const duration = String(d?.duration || '').trim();
    const apiDuration = String(d?.apiDuration || '').trim();
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const price = Number(d?.price);
    const priceReseller = d?.priceReseller !== undefined && d?.priceReseller !== '' ? Number(d.priceReseller) : price;
    const priceProReseller = d?.priceProReseller !== undefined && d?.priceProReseller !== '' ? Number(d.priceProReseller) : priceReseller;
    if (!name || !duration) return res.status(400).json({ success: false, error: `Duration #${i + 1}: name and duration label are required` });
    if (!price || price <= 0) return res.status(400).json({ success: false, error: `Duration #${i + 1}: user price must be a positive number` });
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    if (!priceReseller || priceReseller <= 0) return res.status(400).json({ success: false, error: `Duration #${i + 1}: reseller price must be a positive number` });
    if (!priceProReseller || priceProReseller <= 0) return res.status(400).json({ success: false, error: `Duration #${i + 1}: pro reseller price must be a positive number` });

    const sku = `custom_${pid}_${i + 1}_${Date.now().toString(36)}`;
    const product = { pid, row, name, duration, price, priceReseller, priceProReseller, image, tags, createdAt: Date.now(), ...(apiDuration ? { apiDuration } : {}), ...(downloadLink ? { downloadLink } : {}) };
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    batch.set(db().collection('customProducts').doc(sku), product);
    created.push({ sku, ...product });
  }

  await batch.commit();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  invalidateCustomProductCache();
  res.json({ success: true, row, products: created });
}));

router.post('/products/:sku/edit', asyncHandler(async (req, res) => {
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const sku = String(req.params.sku || '').trim();
  const fields = {};
  for (const key of ['image', 'name', 'duration', 'pid']) {
    if (req.body?.[key] !== undefined) {
      const v = String(req.body[key]).trim();
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      if (!v) return res.status(400).json({ success: false, error: `${key} can't be empty` });
      fields[key] = v;
    }
  }
  if (req.body?.price !== undefined) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const v = Math.round(Number(req.body.price) * 100) / 100;
    if (!v || v <= 0) return res.status(400).json({ success: false, error: 'User price must be a positive number' });
    fields.price = v;
  }
  if (req.body?.priceReseller !== undefined) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const v = Math.round(Number(req.body.priceReseller) * 100) / 100;
    if (!v || v <= 0) return res.status(400).json({ success: false, error: 'Reseller price must be a positive number' });
    fields.priceReseller = v;
  }
  if (req.body?.priceProReseller !== undefined) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const v = Math.round(Number(req.body.priceProReseller) * 100) / 100;
    if (!v || v <= 0) return res.status(400).json({ success: false, error: 'Pro reseller price must be a positive number' });
    fields.priceProReseller = v;
  }
  if (req.body?.tags !== undefined) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const v = normalizeTags(req.body.tags);
    if (!v.length) return res.status(400).json({ success: false, error: `Select at least one tag (${VALID_TAGS.join(', ')})` });
    fields.tags = v;
  }
  if (req.body?.apiDuration !== undefined) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const v = String(req.body.apiDuration).trim();
    if (v && !API_DURATION_RE.test(v)) return res.status(400).json({ success: false, error: 'API duration may only use letters, numbers, spaces and _ . + - (max 40 characters)' });
    fields.apiDuration = v;
  }
  if (req.body?.downloadLink !== undefined) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    try {
      fields.downloadLink = normalizeUrlField(req.body.downloadLink, 'Download link', { maxLen: 500 });
    } catch (e) {
      if (e instanceof RuleError) return res.status(e.status).json({ success: false, error: e.message });
      throw e;
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    }
  }
  if (!Object.keys(fields).length) return res.status(400).json({ success: false, error: 'Nothing to update' });

  const custom = await getCustomProductRaw(sku);
// src by SRT X CHEATS. Copy right SRT X CHEATS

  if (custom && ['pid', 'duration', 'apiDuration'].some((k) => fields[k] !== undefined && fields[k] !== (custom[k] ?? ''))) {
    const merged = { ...custom, ...fields };
    const clash = findLabelConflict(await loadPidProducts(merged.pid), merged.pid, apiLabel(merged), sku);
    if (clash) {
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      return res.status(400).json({ success: false, error: `pid ${merged.pid} already has "${apiLabel(clash)}" (${clash.name}). The reseller API couldn't tell them apart — use a different API duration.` });
    }
  }

  if (custom) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    await db().collection('customProducts').doc(sku).set(fields, { merge: true });
    invalidateCustomProductCache();
  } else if (CATALOG[sku]) {
    await db().collection('productStatus').doc(sku).set({ ...fields, updatedAt: Date.now() }, { merge: true });
    invalidateMaintenanceCache();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  } else {
    return res.status(404).json({ success: false, error: 'Unknown sku' });
  }
  res.json({ success: true, sku, updated: fields });
}));
// src by SRT X CHEATS. Copy right SRT X CHEATS

router.post('/products/:sku/delete', asyncHandler(async (req, res) => {
  const sku = String(req.params.sku || '').trim();
  if (CATALOG[sku]) {
    return res.status(400).json({ success: false, error: "That's a built-in product — use Maintenance to disable it instead of deleting" });
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  }
  const custom = await getCustomProductRaw(sku);
  if (!custom) {
    // already deleted (the admin list was out of date): clean up leftovers, refresh caches, report success
    await db().collection('productStatus').doc(sku).delete().catch(() => {});
    invalidateCustomProductCache();
    invalidateMaintenanceCache();
    return res.json({ success: true, sku, alreadyDeleted: true });
  }

  if (custom.stockMode) await deleteAllKeys(sku);
  await deleteCustomProduct(sku);
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  await db().collection('productStatus').doc(sku).delete().catch(() => {});
  invalidateMaintenanceCache();
  res.json({ success: true, sku });
}));

// src by SRT X CHEATS. Copy right SRT X CHEATS
// ---- manual-stock products: owner pastes the keys by hand, one pool per duration ----------------
// Image goes to imgbb through the server so the imgbb API key never reaches the browser.
router.post('/products/upload-image', asyncHandler(async (req, res) => {
  try {
    const url = await uploadImage(req.body?.image, 'product');
    res.json({ success: true, url });
  } catch (e) {
    res.status(e.status || 500).json({ success: false, error: e.message || 'Upload failed' });
  }
}));

router.post('/products/create-stock', asyncHandler(async (req, res) => {
  const image = String(req.body?.image || '').trim();
  const row = String(req.body?.row || '').trim().slice(0, 80);
  const tags = normalizeTags(req.body?.tags);
  const durations = Array.isArray(req.body?.durations) ? req.body.durations : [];
  if (!/^https:\/\//i.test(image)) return res.status(400).json({ success: false, error: 'Image must be an https:// link (upload one, or paste an imgbb link)' });
  if (!row) return res.status(400).json({ success: false, error: 'Product name is required' });
  if (!durations.length) return res.status(400).json({ success: false, error: 'Add at least one duration + price' });
  if (durations.length > 20) return res.status(400).json({ success: false, error: 'Too many durations in one go — split it up' });

  const pid = `stock_${Date.now().toString(36)}`;
  const seen = new Set();
  const batch = db().batch();
  const created = [];
  for (let i = 0; i < durations.length; i++) {
    const d = durations[i];
    const duration = String(d?.duration || '').trim().slice(0, 60);
    const price = Number(d?.price);
    const priceReseller = d?.priceReseller !== undefined && d?.priceReseller !== '' ? Number(d.priceReseller) : price;
    const priceProReseller = d?.priceProReseller !== undefined && d?.priceProReseller !== '' ? Number(d.priceProReseller) : priceReseller;
    if (!duration) return res.status(400).json({ success: false, error: `Duration #${i + 1}: label is required` });
    if (seen.has(normDuration(duration))) return res.status(400).json({ success: false, error: `Duration #${i + 1}: "${duration}" is listed twice` });
    seen.add(normDuration(duration));
    for (const [label, v] of [['user', price], ['reseller', priceReseller], ['pro reseller', priceProReseller]]) {
      if (!v || v <= 0) return res.status(400).json({ success: false, error: `Duration #${i + 1}: ${label} price must be a positive number` });
    }
    const sku = `custom_${pid}_${i + 1}_${Date.now().toString(36)}`;
    const product = { pid, row, name: `${row} ${duration}`, duration, price, priceReseller, priceProReseller, image, tags, stockMode: true, stock: 0, createdAt: Date.now() };
    batch.set(db().collection('customProducts').doc(sku), product);
    created.push({ sku, ...product });
  }
  await batch.commit();
  invalidateCustomProductCache();
  res.json({ success: true, row, products: created });
}));

async function requireStockSku(req, res) {
  const sku = String(req.params.sku || '').trim();
  const custom = await getCustomProductRaw(sku);
  if (!custom || custom.stockMode !== true) {
    res.status(404).json({ success: false, error: 'That duration is not a manual-stock product' });
    return null;
  }
  return { sku, custom };
}

router.get('/products/:sku/stock', asyncHandler(async (req, res) => {
  const hit = await requireStockSku(req, res);
  if (!hit) return;
  res.json({ success: true, sku: hit.sku, keys: await listKeys(hit.sku) });
}));

router.post('/products/:sku/add-stock', asyncHandler(async (req, res) => {
  const hit = await requireStockSku(req, res);
  if (!hit) return;
  let keys;
  try { keys = cleanKeys(req.body?.keys); } catch (e) { return res.status(e.status || 400).json({ success: false, error: e.message }); }
  if (!keys.length) return res.status(400).json({ success: false, error: 'Paste at least one key' });
  if (keys.length > MAX_KEYS_PER_ADD) return res.status(400).json({ success: false, error: `Add at most ${MAX_KEYS_PER_ADD} keys at a time` });

  const { added, skipped } = await addKeys(hit.sku, keys);
  if (added) invalidateCustomProductCache();
  const fresh = await getCustomProductRaw(hit.sku);
  res.json({ success: true, sku: hit.sku, added, skipped, stock: Math.max(0, Number(fresh?.stock) || 0) });
}));

router.post('/products/:sku/stock/remove', asyncHandler(async (req, res) => {
  const hit = await requireStockSku(req, res);
  if (!hit) return;
  const ok = await removeKey(hit.sku, req.body?.id);
  if (!ok) return res.status(404).json({ success: false, error: 'Key not found (already sold or removed)' });
  invalidateCustomProductCache();
  res.json({ success: true });
}));

router.get('/products/whatsapp', asyncHandler(async (req, res) => {
  const snap = await db().collection('whatsappProducts').get();
  const products = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  res.json({ success: true, products });
}));
// src by SRT X CHEATS. Copy right SRT X CHEATS

router.post('/products/create-whatsapp', asyncHandler(async (req, res) => {
  const image = String(req.body?.image || '').trim();
  const name = String(req.body?.name || '').trim();
  const price = Math.round(Number(req.body?.price) * 100) / 100;
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const priceReseller = req.body?.priceReseller !== undefined && req.body?.priceReseller !== '' ? Math.round(Number(req.body.priceReseller) * 100) / 100 : price;
  const priceProReseller = req.body?.priceProReseller !== undefined && req.body?.priceProReseller !== '' ? Math.round(Number(req.body.priceProReseller) * 100) / 100 : priceReseller;
  const whatsappNumber = String(req.body?.whatsappNumber || '').replace(/[^\d]/g, '');
  const whatsappMessage = String(req.body?.whatsappMessage || '').trim().slice(0, 400);
  const viewDetails = String(req.body?.viewDetails || '').trim().slice(0, 1000);
// src by SRT X CHEATS. Copy right SRT X CHEATS

  if (!image) return res.status(400).json({ success: false, error: 'Image link is required' });
  if (!name) return res.status(400).json({ success: false, error: 'Product name is required' });
  if (!price || price <= 0) return res.status(400).json({ success: false, error: 'User price must be a positive number' });
  if (!priceReseller || priceReseller <= 0) return res.status(400).json({ success: false, error: 'Reseller price must be a positive number' });
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (!priceProReseller || priceProReseller <= 0) return res.status(400).json({ success: false, error: 'Pro reseller price must be a positive number' });
  if (!whatsappNumber) return res.status(400).json({ success: false, error: 'WhatsApp number is required (digits only, with country code)' });

  const id = `wa_${Date.now().toString(36)}`;
  const product = { image, name, price, priceReseller, priceProReseller, whatsappNumber, whatsappMessage, viewDetails, createdAt: Date.now() };
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  await db().collection('whatsappProducts').doc(id).set(product);
  invalidateWhatsappProductCache();
  res.json({ success: true, id, ...product });
}));

// src by SRT X CHEATS. Copy right SRT X CHEATS
router.post('/products/whatsapp/:id/edit', asyncHandler(async (req, res) => {
  const id = String(req.params.id || '').trim();
  const existing = await getWhatsappProductRaw(id);
  if (!existing) return res.status(404).json({ success: false, error: 'Unknown product' });

  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const fields = {};
  for (const key of ['image', 'name', 'whatsappMessage', 'viewDetails']) {
    if (req.body?.[key] !== undefined) fields[key] = String(req.body[key]).trim();
  }
  if (req.body?.whatsappNumber !== undefined) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const v = String(req.body.whatsappNumber).replace(/[^\d]/g, '');
    if (!v) return res.status(400).json({ success: false, error: 'WhatsApp number is required' });
    fields.whatsappNumber = v;
  }
  if (req.body?.price !== undefined) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const v = Math.round(Number(req.body.price) * 100) / 100;
    if (!v || v <= 0) return res.status(400).json({ success: false, error: 'User price must be a positive number' });
    fields.price = v;
  }
  if (req.body?.priceReseller !== undefined) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const v = Math.round(Number(req.body.priceReseller) * 100) / 100;
    if (!v || v <= 0) return res.status(400).json({ success: false, error: 'Reseller price must be a positive number' });
    fields.priceReseller = v;
  }
  if (req.body?.priceProReseller !== undefined) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const v = Math.round(Number(req.body.priceProReseller) * 100) / 100;
    if (!v || v <= 0) return res.status(400).json({ success: false, error: 'Pro reseller price must be a positive number' });
    fields.priceProReseller = v;
  }
  if (!Object.keys(fields).length) return res.status(400).json({ success: false, error: 'Nothing to update' });
// src by SRT X CHEATS. Copy right SRT X CHEATS

  await db().collection('whatsappProducts').doc(id).set(fields, { merge: true });
  invalidateWhatsappProductCache();
  res.json({ success: true, id, updated: fields });
}));
// src by SRT X CHEATS. Copy right SRT X CHEATS

router.post('/products/whatsapp/:id/delete', asyncHandler(async (req, res) => {
  const id = String(req.params.id || '').trim();
  const existing = await getWhatsappProductRaw(id);
  if (!existing) return res.status(404).json({ success: false, error: 'Unknown product' });
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  await deleteWhatsappProduct(id);
  res.json({ success: true, id });
}));


// src by SRT X CHEATS. Copy right SRT X CHEATS
// ---- shop project (store source code) products ----
router.get('/products/shopsrc', asyncHandler(async (req, res) => {
  const snap = await db().collection('shopSrcProducts').get();
  res.json({ success: true, products: snap.docs.map((d) => ({ id: d.id, ...d.data() })) });
}));

router.post('/products/create-shopsrc', asyncHandler(async (req, res) => {
  const image = String(req.body?.image || '').trim();
  const name = String(req.body?.name || '').trim().slice(0, 80);
  const price = Math.round(Number(req.body?.price) * 100) / 100;
  const priceReseller = req.body?.priceReseller !== undefined && req.body?.priceReseller !== '' ? Math.round(Number(req.body.priceReseller) * 100) / 100 : price;
  const priceProReseller = req.body?.priceProReseller !== undefined && req.body?.priceProReseller !== '' ? Math.round(Number(req.body.priceProReseller) * 100) / 100 : priceReseller;
  const features = parseFeatures(req.body?.features);
  if (!/^https:\/\//i.test(image)) return res.status(400).json({ success: false, error: 'Image link must start with https:// (postimage / imgbb link)' });
  if (!name) return res.status(400).json({ success: false, error: 'Product name is required' });
  for (const [label, v] of [['User', price], ['Reseller', priceReseller], ['Pro reseller', priceProReseller]]) {
    if (!v || v <= 0) return res.status(400).json({ success: false, error: `${label} price must be a positive number` });
  }
  const id = `ss_${Date.now().toString(36)}`;
  const product = { image, name, price, priceReseller, priceProReseller, features: features.length ? features : DEFAULT_FEATURES, createdAt: Date.now() };
  await db().collection('shopSrcProducts').doc(id).set(product);
  invalidateShopSrcProductCache();
  res.json({ success: true, id, ...product });
}));

router.post('/products/shopsrc/:id/edit', asyncHandler(async (req, res) => {
  const id = String(req.params.id || '').trim();
  if (!(await getShopSrcProductRaw(id))) return res.status(404).json({ success: false, error: 'Unknown product' });
  const fields = {};
  if (req.body?.name !== undefined) { fields.name = String(req.body.name).trim().slice(0, 80); if (!fields.name) return res.status(400).json({ success: false, error: 'Name required' }); }
  if (req.body?.image !== undefined) {
    fields.image = String(req.body.image).trim();
    if (!/^https:\/\//i.test(fields.image)) return res.status(400).json({ success: false, error: 'Image link must start with https://' });
  }
  for (const k of ['price', 'priceReseller', 'priceProReseller']) {
    if (req.body?.[k] === undefined) continue;
    const v = Number(req.body[k]);
    if (!v || v <= 0) return res.status(400).json({ success: false, error: `${k} must be a positive number` });
    fields[k] = v;
  }
  if (req.body?.features !== undefined) {
    const f = parseFeatures(req.body.features);
    if (!f.length) return res.status(400).json({ success: false, error: 'Add at least one detail line' });
    fields.features = f;
  }
  if (!Object.keys(fields).length) return res.status(400).json({ success: false, error: 'Nothing to update' });
  await db().collection('shopSrcProducts').doc(id).set(fields, { merge: true });
  invalidateShopSrcProductCache();
  res.json({ success: true, id, updated: fields });
}));

router.post('/products/shopsrc/:id/delete', asyncHandler(async (req, res) => {
  const id = String(req.params.id || '').trim();
  if (!(await getShopSrcProductRaw(id))) return res.status(404).json({ success: false, error: 'Unknown product' });
  await deleteShopSrcProduct(id);
  res.json({ success: true, id });
}));


// ---- shop-project ORDER TRACKING (admin moves each order through the stages) ----
router.get('/shop-orders', asyncHandler(async (req, res) => {
  const snap = await db().collection('shopOrders').orderBy('createdAt', 'desc').limit(100).get();
  res.json({
    success: true,
    orders: snap.docs.map((d) => {
      const o = d.data();
      return {
        id: d.id, uid: o.uid, email: o.email || '', buyerName: o.details?.name || '', productName: o.productName, price: o.price,
        submitted: !!o.submitted, stageIndex: Number(o.stageIndex || 0), createdAt: o.createdAt || null,
      };
    }),
  });
}));

router.get('/shop-orders/:id', asyncHandler(async (req, res) => {
  const snap = await db().collection('shopOrders').doc(String(req.params.id)).get();
  if (!snap.exists) return res.status(404).json({ success: false, error: 'Order not found' });
  const o = snap.data();
  res.json({ success: true, order: { id: snap.id, ...o, timeline: timeline(o) } });
}));

router.post('/shop-orders/:id/stage', asyncHandler(async (req, res) => {
  const n = Number(req.body?.stage);
  if (!Number.isInteger(n) || n < 0 || n > 5) return res.status(400).json({ success: false, error: 'Stage must be 0-5 (finish the order with "Send details")' });
  const ref = db().collection('shopOrders').doc(String(req.params.id));
  const snap = await ref.get();
  if (!snap.exists) return res.status(404).json({ success: false, error: 'Order not found' });
  const o = snap.data();
  if (!o.submitted) return res.status(409).json({ success: false, error: 'The buyer has not submitted the form yet' });
  const f = stageFields(o, n);
  await ref.set(f, { merge: true });
  res.json({ success: true, stageIndex: n, timeline: timeline({ ...o, ...f }) });
}));

router.post('/shop-orders/:id/deliver', asyncHandler(async (req, res) => {
  const pick = (k, max) => String(req.body?.[k] ?? '').trim().slice(0, max);
  const delivery = { storeLink: pick('storeLink', 300), adminLink: pick('adminLink', 300), unlockUrl: pick('unlockUrl', 300), password: pick('password', 200) };
  for (const [k, v] of Object.entries(delivery)) {
    if (!v) return res.status(400).json({ success: false, error: `${k} is required` });
    if (k !== 'password' && !/^https?:\/\//i.test(v)) return res.status(400).json({ success: false, error: `${k} must start with http:// or https://` });
  }
  const ref = db().collection('shopOrders').doc(String(req.params.id));
  const snap = await ref.get();
  if (!snap.exists) return res.status(404).json({ success: false, error: 'Order not found' });
  const o = snap.data();
  if (!o.submitted) return res.status(409).json({ success: false, error: 'The buyer has not submitted the form yet' });
  const f = stageFields(o, STAGES.length);
  await ref.set({ ...f, delivery, deliveredAt: Date.now() }, { merge: true });
  res.json({ success: true, stageIndex: STAGES.length });
}));

function generateRedeemCode() {
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const group = (n) => Array.from({ length: n }, () => chars[crypto.randomInt(chars.length)]).join('');
  return `SRT_${group(5)}_${group(5)}CHEATS`;
}

// src by SRT X CHEATS. Copy right SRT X CHEATS
const redeemListCache = cachedLoader(async () => {
  const snap = await db().collection('redeemCodes').orderBy('createdAt', 'desc').limit(200).get();
  return snap.docs.map((d) => d.data());
}, { ttlMs: 2 * 60 * 1000, name: 'redeemCodes' });

// src by SRT X CHEATS. Copy right SRT X CHEATS
async function createRedeemCodeDoc({ amount, maxUses, expiresAt, code }) {
  amount = Number(amount);
  if (!amount || amount <= 0) throw Object.assign(new Error('Amount must be a positive number'), { status: 400 });

  if (maxUses === '' || maxUses === undefined || maxUses === null || String(maxUses).toLowerCase() === 'unlimited') {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    maxUses = null;
  } else {
    maxUses = Number(maxUses);
    if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100) {
      throw Object.assign(new Error('Max uses must be a whole number between 1 and 100, or unlimited'), { status: 400 });
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    }
  }

  let expiresAtMs = null;
  if (expiresAt && String(expiresAt).toLowerCase() !== 'unlimited') {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const t = new Date(expiresAt).getTime();
    if (Number.isNaN(t)) throw Object.assign(new Error('Invalid expiry date'), { status: 400 });
    expiresAtMs = t;
  }

  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const finalCode = String(code || '').trim().toUpperCase() || generateRedeemCode();
  const ref = db().collection('redeemCodes').doc(finalCode);
  const existing = await ref.get();
  if (existing.exists) throw Object.assign(new Error('That code already exists'), { status: 409 });

  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const docData = {
    code: finalCode, amount, maxUses, expiresAt: expiresAtMs,
    active: true, usedCount: 0, redeemedBy: [],
    createdAt: Date.now(),
  };
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  await ref.set(docData);
  redeemListCache.invalidate();
  return docData;
}

// src by SRT X CHEATS. Copy right SRT X CHEATS
router.post('/redeem-codes', asyncHandler(async (req, res) => {
  try {
    const result = await createRedeemCodeDoc(req.body || {});
    res.json({ success: true, ...result });
  } catch (e) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    res.status(e.status || 400).json({ success: false, error: e.message });
  }
}));

router.get('/redeem-codes', asyncHandler(async (req, res) => {
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  res.json({ success: true, codes: await redeemListCache.get() });
}));

router.post('/redeem-codes/:code/deactivate', asyncHandler(async (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const ref = db().collection('redeemCodes').doc(code);
  const snap = await ref.get();
  if (!snap.exists) return res.status(404).json({ success: false, error: 'Code not found' });
  await ref.set({ active: false }, { merge: true });
  redeemListCache.invalidate();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  res.json({ success: true });
}));

router.post('/notify', asyncHandler(async (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 80);
  const message = String(req.body?.message || '').trim().slice(0, 500);
  const email = String(req.body?.email || '').trim();
  const type = req.body?.type === 'warning' ? 'warning' : 'announcement';
  if (!title || !message) return res.status(400).json({ success: false, error: 'Enter a title and message' });
  if (type === 'warning' && !email) return res.status(400).json({ success: false, error: 'A payment warning needs the buyer Gmail' });
  let uid = '';
  if (email) {
    const q = await db().collection('users').where('email', '==', email).limit(1).get();
    if (q.empty) return res.status(404).json({ success: false, error: 'No user with that Gmail' });
    uid = q.docs[0].id;
  }
  const pushed = await sendNotification({ title, message, type, uid });
  res.json({ success: true, push: pushed });
}));

// One-time cleanup: round every stored balance to 2 decimals (0.99999999999449 -> 1).
router.post('/fix-balances', asyncHandler(async (req, res) => {
  let fixed = 0, last = null;
  for (;;) {
    let q = db().collection('users').orderBy('__name__').limit(400);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    const batch = db().batch();
    snap.docs.forEach((d) => {
      const b = d.data().balance;
      if (typeof b === 'number' && Math.round(b * 100) / 100 !== b) { batch.update(d.ref, { balance: Math.round(b * 100) / 100 }); fixed++; }
    });
    await batch.commit();
    last = snap.docs[snap.docs.length - 1];
    if (snap.size < 400) break;
  }
  invalidateAllUserDocs?.();
  res.json({ success: true, fixed });
}));

router.get('/sales-24h', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await salesLast24h()) });
}));

router.get('/stats', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await getStats()) });
// src by SRT X CHEATS. Copy right SRT X CHEATS
}));

router.get('/rankings', asyncHandler(async (req, res) => {
  res.json({ success: true, rankings: await getRankings(100) });
}));
// src by SRT X CHEATS. Copy right SRT X CHEATS

router.post('/announcements', asyncHandler(async (req, res) => {
  const message = String(req.body?.message || '').trim();
  if (!message) return res.status(400).json({ success: false, error: 'Write a message first' });
  if (message.length > 500) return res.status(400).json({ success: false, error: 'Keep the message under 500 characters' });
// src by SRT X CHEATS. Copy right SRT X CHEATS

  let gift = null;
  const giftAmount = req.body?.giftAmount;
  if (giftAmount !== undefined && giftAmount !== null && giftAmount !== '') {
    try {
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      gift = await createRedeemCodeDoc({
        amount: giftAmount,
        maxUses: req.body?.giftMaxUses ?? null,
        expiresAt: req.body?.giftExpiresAt ?? null,
      });
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    } catch (e) {
      return res.status(e.status || 400).json({ success: false, error: `Gift code: ${e.message}` });
    }
  }

  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const id = `ann_${Date.now()}`;
  const docData = {
    id, message,
    giftCode: gift?.code || null,
    giftAmount: gift?.amount || null,
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    active: true,
    createdAt: Date.now(),
  };

  const prevActive = await announcementCache.get();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (prevActive.length) {
    const batch = db().batch();
    prevActive.forEach((d) => batch.set(db().collection('announcements').doc(d.id), { active: false }, { merge: true }));
    await batch.commit();
  }
// src by SRT X CHEATS. Copy right SRT X CHEATS

  await db().collection('announcements').doc(id).set(docData);
  announcementCache.invalidate();
  announcementListCache.invalidate();
  sendNotification({ type: 'announcement', title: '📢 New announcement', message: String(message).slice(0, 300) }).catch(() => {});
  res.json({ success: true, announcement: docData });
// src by SRT X CHEATS. Copy right SRT X CHEATS
}));

router.get('/announcements', asyncHandler(async (req, res) => {
  res.json({ success: true, announcements: await announcementListCache.get() });
}));
// src by SRT X CHEATS. Copy right SRT X CHEATS

router.post('/announcements/:id/deactivate', asyncHandler(async (req, res) => {
  const id = String(req.params.id || '').trim();
  const ref = db().collection('announcements').doc(id);
  const snap = await ref.get();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (!snap.exists) return res.status(404).json({ success: false, error: 'Announcement not found' });
  await ref.set({ active: false }, { merge: true });
  announcementCache.invalidate();
  announcementListCache.invalidate();
  res.json({ success: true });
// src by SRT X CHEATS. Copy right SRT X CHEATS
}));

router.get('/users', asyncHandler(async (req, res) => {
  const topupDays = req.query.topupDays ? parseInt(req.query.topupDays, 10) : null;
  const q = String(req.query.q || '').trim().toLowerCase();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 200));
  const cutoff = topupDays ? Date.now() - topupDays * 24 * 60 * 60 * 1000 : null;

  let rows = await getDirectory();
  if (cutoff !== null) rows = rows.filter((r) => r.lastTopupAt && r.lastTopupAt >= cutoff);
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (q) rows = rows.filter((r) => `${r.name} ${r.email} ${r.whatsapp} ${r.uid}`.toLowerCase().includes(q));
  rows = [...rows].sort((a, b) => (topupDays ? (b.lastTopupAt || 0) - (a.lastTopupAt || 0) : b.totalSpent - a.totalSpent));

  res.json({ success: true, total: rows.length, users: rows.slice(0, limit) });
}));
// src by SRT X CHEATS. Copy right SRT X CHEATS

router.get('/glory-stock', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await getStock({ fresh: true })) });
}));

// src by SRT X CHEATS. Copy right SRT X CHEATS
router.post('/glory-stock', asyncHandler(async (req, res) => {
  const action = String(req.body?.action || '');
  const amount = Number(req.body?.amount);
  let stock;
  if (action === 'unlimited') {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    stock = await setStock({ enabled: false, available: 0 });
  } else if (action === 'set' || action === 'add') {
    const ok = action === 'set'
      ? Number.isInteger(amount) && amount >= 0 && amount <= 10000
      : Number.isInteger(amount) && amount >= -10000 && amount <= 10000 && amount !== 0;
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    if (!ok) return res.status(400).json({ success: false, error: 'Enter a whole number (0 to 10000).' });
    stock = action === 'set' ? await setStock({ enabled: true, available: amount }) : await addStock(amount);
  } else {
    return res.status(400).json({ success: false, error: 'action must be set, add or unlimited' });
  }
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  telegramNotify(`🤖 <b>Glory Bot stock</b> ${action}: ${stock.enabled ? `${stock.available} available` : 'unlimited'} (admin panel)`);
  res.json({ success: true, ...stock });
}));

router.post('/ban', asyncHandler(async (req, res) => {
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const uid = String(req.body?.uid || '').trim();
  const duration = String(req.body?.duration || '').trim();
  if (!uid) return res.status(400).json({ success: false, error: 'Provide a uid' });
  if (!BAN_DURATIONS[duration]) {
    return res.status(400).json({ success: false, error: `duration must be one of: ${Object.keys(BAN_DURATIONS).join(', ')}` });
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  }
  const userRef = db().collection('users').doc(uid);
  const snap = await userRef.get();
  if (!snap.exists) return res.status(404).json({ success: false, error: 'No user found with that uid' });

  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const ban = makeBan(duration);
  const d = snap.data();
  const log = d.adminLog || [];
  log.push({ delta: 0, note: `Banned — ${ban.label}`, resultingBalance: Number(d.balance || 0), at: new Date().toISOString() });
  await userRef.set({ ban, banned: true, adminLog: log }, { merge: true });
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  invalidateUserDoc(uid, { history: false });
  telegramNotify(`🚫 <b>User banned</b> — ${esc(ban.label)}\nUID: <code>${esc(uid)}</code>\n${esc(d.email || '')}`);
  res.json({ success: true, uid, ban });
}));

// src by SRT X CHEATS. Copy right SRT X CHEATS
router.post('/reset-fake-strikes', asyncHandler(async (req, res) => {
  const uid = String(req.body?.uid || '').trim();
  if (!uid) return res.status(400).json({ success: false, error: 'Provide a uid' });
  const userRef = db().collection('users').doc(uid);
  const snap = await userRef.get();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (!snap.exists) return res.status(404).json({ success: false, error: 'No user found with that uid' });
  await userRef.set({ fakePayment: admin.firestore.FieldValue.delete() }, { merge: true });
  invalidateUserDoc(uid, { history: false });
  res.json({ success: true, uid });
}));
// src by SRT X CHEATS. Copy right SRT X CHEATS

router.post('/unban', asyncHandler(async (req, res) => {
  const uid = String(req.body?.uid || '').trim();
  if (!uid) return res.status(400).json({ success: false, error: 'Provide a uid' });
  const userRef = db().collection('users').doc(uid);
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const snap = await userRef.get();
  if (!snap.exists) return res.status(404).json({ success: false, error: 'No user found with that uid' });

  const d = snap.data();
  const log = d.adminLog || [];
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  log.push({ delta: 0, note: 'Unbanned', resultingBalance: Number(d.balance || 0), at: new Date().toISOString() });
  await userRef.set({ ban: admin.firestore.FieldValue.delete(), banned: admin.firestore.FieldValue.delete(), adminLog: log }, { merge: true });
  invalidateUserDoc(uid, { history: false });
  telegramNotify(`✅ <b>User unbanned</b>\nUID: <code>${esc(uid)}</code>\n${esc(d.email || '')}`);
  res.json({ success: true, uid });
// src by SRT X CHEATS. Copy right SRT X CHEATS
}));

router.get('/banned', asyncHandler(async (req, res) => {
  const q = await db().collection('users').where('banned', '==', true).limit(200).get();
  const banned = [];
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  for (const doc of q.docs) {
    const data = doc.data();
    const ban = activeBan(data);
    if (ban) banned.push({ uid: doc.id, email: data.email || '', profileName: data.profileName || '', ...ban });
  }
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  banned.sort((a, b) => (b.at || 0) - (a.at || 0));
  res.json({ success: true, banned });
}));

const botErr = (res, e) => {
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (e instanceof RuleError) return res.status(e.status).json({ success: false, error: e.message });
  throw e;
};

router.get('/leaderboard-bots', asyncHandler(async (req, res) => {
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  res.json({ success: true, bots: await listBots() });
}));

router.post('/leaderboard-bots', asyncHandler(async (req, res) => {
  try {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const bot = await createBot(req.body || {});
    leaderboardCache.invalidate();
    res.json({ success: true, bot });
  } catch (e) { botErr(res, e); }
}));
// src by SRT X CHEATS. Copy right SRT X CHEATS

router.post('/leaderboard-bots/:id/edit', asyncHandler(async (req, res) => {
  try {
    const bot = await updateBot(req.params.id, req.body || {});
    leaderboardCache.invalidate();
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    res.json({ success: true, bot });
  } catch (e) { botErr(res, e); }
}));

router.post('/leaderboard-bots/:id/delete', asyncHandler(async (req, res) => {
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  try {
    await deleteBot(req.params.id);
    leaderboardCache.invalidate();
    res.json({ success: true });
  } catch (e) { botErr(res, e); }
// src by SRT X CHEATS. Copy right SRT X CHEATS
}));

router.get('/policy', asyncHandler(async (req, res) => {
  const snap = await db().collection('config').doc('policy').get();
  const data = snap.exists ? snap.data() : {};
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  res.json({ success: true, title: data.title || '', body: data.body || '', updatedAt: data.updatedAt || null });
}));

router.post('/policy', asyncHandler(async (req, res) => {
  const title = String(req.body?.title || '').trim();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const body = String(req.body?.body || '').trim();
  if (!title) return res.status(400).json({ success: false, error: 'Title is required' });
  if (!body) return res.status(400).json({ success: false, error: 'Policy text is required' });
  if (body.length > 20000) return res.status(400).json({ success: false, error: 'Policy text is too long (max 20,000 characters)' });

  // src by SRT X CHEATS. Copy right SRT X CHEATS
  await db().collection('config').doc('policy').set({ title, body, updatedAt: Date.now() }, { merge: true });
  policyCache.invalidate();
  res.json({ success: true });
}));

// src by SRT X CHEATS. Copy right SRT X CHEATS
router.get('/welcome-popup', asyncHandler(async (req, res) => {
  const snap = await db().collection('config').doc('welcomePopup').get();
  const d = snap.exists ? snap.data() : {};
  res.json({ success: true, url: d.url || '', enabled: d.enabled !== false, updatedAt: d.updatedAt || null });
}));
// src by SRT X CHEATS. Copy right SRT X CHEATS

router.post('/welcome-popup', asyncHandler(async (req, res) => {
  const url = String(req.body?.url || '').trim();
  const enabled = req.body?.enabled !== false;
  if (enabled && !/^https?:\/\/[^\s]+$/i.test(url)) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    return res.status(400).json({ success: false, error: 'Enter a full link starting with http:// or https://' });
  }
  if (url.length > 500) return res.status(400).json({ success: false, error: 'Link is too long' });
  await db().collection('config').doc('welcomePopup').set({ url, enabled, updatedAt: Date.now() }, { merge: true });
  res.json({ success: true });
// src by SRT X CHEATS. Copy right SRT X CHEATS
}));

router.get('/api-settings', asyncHandler(async (req, res) => {
  const s = await getApiSettings();
  res.json({ success: true, enabled: s.enabled, updatedAt: s.updatedAt });
// src by SRT X CHEATS. Copy right SRT X CHEATS
}));

router.post('/api-settings', asyncHandler(async (req, res) => {
  if (typeof req.body?.enabled !== 'boolean') {
    return res.status(400).json({ success: false, error: 'enabled must be true or false' });
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  }
  await setApiEnabled(req.body.enabled);
  telegramNotify(`${req.body.enabled ? '🟢' : '🔴'} <b>RESELLER API turned ${req.body.enabled ? 'ON' : 'OFF'}</b> (admin panel)`, 'reseller');
  res.json({ success: true, enabled: req.body.enabled });
}));
// src by SRT X CHEATS. Copy right SRT X CHEATS

router.get('/api-clients', asyncHandler(async (req, res) => {
  const snap = await db().collection('apiClients').limit(300).get();
  if (snap.empty) return res.json({ success: true, clients: [] });

  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const userSnaps = await db().getAll(...snap.docs.map((d) => db().collection('users').doc(d.id)));
  const userById = {};
  userSnaps.forEach((u) => { if (u.exists) userById[u.id] = u.data(); });

  const clients = snap.docs.map((d) => {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const c = d.data();
    const u = userById[d.id] || {};
    return {
      uid: d.id, email: u.email || c.email || '', name: u.profileName || '',
      role: u.role || 'user', balance: Number(u.balance || 0),
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      totalKeysBought: Number(u.totalKeysBought || 0),
      prefix: c.prefix || '', createdAt: c.createdAt || null,
      regeneratedAt: c.regeneratedAt || null, lastUsedAt: c.lastUsedAt || null,
      disabled: !!c.disabled,
    };
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  }).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  res.json({ success: true, clients });
}));

// src by SRT X CHEATS. Copy right SRT X CHEATS
router.post('/api-clients/:uid/disable', asyncHandler(async (req, res) => {
  const uid = String(req.params.uid || '').trim();
  if (typeof req.body?.disabled !== 'boolean') {
    return res.status(400).json({ success: false, error: 'disabled must be true or false' });
  }
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const ref = db().collection('apiClients').doc(uid);
  if (!(await ref.get()).exists) return res.status(404).json({ success: false, error: 'That user has no API keys' });
  await ref.update({ disabled: req.body.disabled, disabledAt: req.body.disabled ? Date.now() : null });
  res.json({ success: true, uid, disabled: req.body.disabled });
}));
// src by SRT X CHEATS. Copy right SRT X CHEATS

router.post('/api-clients/:uid/revoke', asyncHandler(async (req, res) => {
  const uid = String(req.params.uid || '').trim();
  const ref = db().collection('apiClients').doc(uid);
  if (!(await ref.get()).exists) return res.status(404).json({ success: false, error: 'That user has no API keys' });
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  await ref.delete();
  res.json({ success: true, uid });
}));

// ───────────── PRO / SUB accounts with username + password (Pro login) ─────────────
router.get('/pro-accounts', asyncHandler(async (req, res) => {
  const q = await db().collection('users').where('managed', '==', true).limit(500).get();
  const logins = new Map();
  await Promise.all(q.docs.map(async (x) => {
    const n = x.data().loginName;
    if (n) { const l = await db().collection('proLogins').doc(n).get(); logins.set(x.id, l.exists ? l.data() : {}); }
  }));
  const accounts = q.docs.map((x) => {
    const u = x.data(), l = logins.get(x.id) || {};
    return { uid: x.id, username: u.loginName || '', name: u.profileName || '', role: u.role, parentUid: u.parentUid || '', ownerUid: u.ownerUid || '',
      balance: Number(u.balance || 0), keys: Number(u.totalKeysBought || 0), percent: u.role === 'sub_reseller' ? Number(u.profitPercent || 0) : null,
      disabled: !!l.disabled, lastLoginAt: l.lastLoginAt || '', createdAt: u.createdAt || '', via: u.createdVia || '' };
  }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  res.json({ success: true, accounts });
}));

router.post('/pro-accounts/create', asyncHandler(async (req, res) => {
  const balance = Number(req.body?.balance || 0);
  if (!Number.isFinite(balance) || balance < 0 || balance > 1e7) return res.status(400).json({ success: false, error: 'Starting balance is not valid.' });
  try {
    const a = await createManagedAccount({ kind: 'pro', username: req.body?.username, password: req.body?.password, name: String(req.body?.name || '').trim(), balance, createdBy: 'admin' });
    res.json({ success: true, ...a, balance });
  } catch (e) {
    if (e && e.message === 'USERNAME_TAKEN') return res.status(409).json({ success: false, error: 'That username is already taken.' });
    if (e && e.status === 400) return res.status(400).json({ success: false, error: e.message });
    throw e;
  }
}));

router.post('/pro-accounts/reset-password', asyncHandler(async (req, res) => {
  const c = await resetPassword(String(req.body?.uid || ''));
  if (!c) return res.status(404).json({ success: false, error: 'Account not found.' });
  res.json({ success: true, ...c });
}));

router.post('/pro-accounts/disable', asyncHandler(async (req, res) => {
  const ok = await setLoginDisabled(String(req.body?.uid || ''), !!req.body?.disabled);
  if (!ok) return res.status(404).json({ success: false, error: 'Account not found.' });
  res.json({ success: true, disabled: !!req.body?.disabled });
}));

router.get('/api-orders', asyncHandler(async (req, res) => {
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const uid = String(req.query.uid || '').trim();
  if (!uid) return res.status(400).json({ success: false, error: 'Provide a uid' });
  const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 30));
  const snap = await db().collection('users').doc(uid).collection('apiOrders').orderBy('createdAt', 'desc').limit(limit).get();
  res.json({
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    success: true,
    orders: snap.docs.map((d) => {
      const o = d.data();
      return {
        orderId: o.orderId, status: o.status, product: o.productRow, pid: o.pid, duration: o.durationLabel,
        // src by SRT X CHEATS. Copy right SRT X CHEATS
        quantity: o.quantity, delivered: o.delivered || 0, charged: o.charged || 0, refunded: o.refunded || 0,
        keys: o.keys || [], createdAt: o.createdAt, finishedAt: o.finishedAt || null, error: o.error || null,
      };
    }),
  });
// src by SRT X CHEATS. Copy right SRT X CHEATS
}));

// $ credit system: admin sets how many NRP = $1 (user dashboards show balance and prices in $ automatically)
router.get('/currency', asyncHandler(async (req, res) => {
  res.json({ success: true, nrpPerUsd: await getNrpPerUsd({ fresh: true }) });
}));
router.post('/currency', asyncHandler(async (req, res) => {
  let rate;
  try { rate = await setNrpPerUsd(req.body?.nrpPerUsd, req.email || 'admin'); }
  catch (e) { return res.status(400).json({ success: false, error: e.message }); }
  telegramNotify(`💲 <b>Currency rate changed</b>\n1$ = <b>${rate} NRP</b>\nBy ${esc(req.email || 'admin')}`);
  res.json({ success: true, nrpPerUsd: rate });
}));

// ───────────────────────── bulk delete ─────────────────────────
// Deletes custom products only (built-in catalog entries cannot be deleted, use Maintenance). A copy of every deleted
// product document is kept in `deletedProducts` (RULES.md: never destroy data without a copy). Unsold manual-stock keys are removed.
async function removeCustomDocs(docs) {
  let n = 0;
  for (const snap of docs) {
    const sku = snap.id; const d = snap.data();
    if (CATALOG[sku]) continue;
    await db().collection('deletedProducts').doc(`${sku}_${Date.now().toString(36)}`).set({ sku, deletedAt: Date.now(), by: 'admin-panel', product: d }).catch(() => {});
    if (d.stockMode) await deleteAllKeys(sku).catch(() => {});
    await snap.ref.delete();
    await db().collection('productStatus').doc(sku).delete().catch(() => {});
    n++;
  }
  invalidateCustomProductCache();
  invalidateMaintenanceCache();
  return n;
}

// delete ONE product with ALL its durations (same product name = "row")
router.post('/products/delete-group', asyncHandler(async (req, res) => {
  const row = String(req.body?.row || '').trim();
  const skus = Array.isArray(req.body?.skus) ? [...new Set(req.body.skus.map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 200) : [];
  if (!row && !skus.length) return res.status(400).json({ success: false, error: 'Product name or skus required' });
  const found = new Map();
  // exact skus shown in the admin list
  for (const sku of skus) {
    if (CATALOG[sku]) continue;
    const d = await db().collection('customProducts').doc(sku).get();
    if (d.exists) found.set(sku, d);
  }
  // plus every duration saved under the same name (row or name)
  if (row) {
    for (const field of ['row', 'name']) {
      const q = await db().collection('customProducts').where(field, '==', row).get();
      q.forEach((d) => found.set(d.id, d));
    }
  }
  const deleted = await removeCustomDocs([...found.values()]);
  // anything in the list that was already gone: clean leftovers so the list stops showing it
  for (const sku of skus) if (!found.has(sku) && !CATALOG[sku]) await db().collection('productStatus').doc(sku).delete().catch(() => {});
  invalidateCustomProductCache();
  invalidateMaintenanceCache();
  if (deleted) telegramNotify(`🗑 <b>Product deleted</b>\n${esc(row || skus[0])} — ${deleted} duration(s)\nBy ${esc(req.email || 'admin')}`);
  res.json({ success: true, row, deleted });
}));

// delete EVERY custom product (needs the typed confirmation)
router.post('/products/delete-all', asyncHandler(async (req, res) => {
  if (String(req.body?.confirm || '') !== 'DELETE ALL') return res.status(400).json({ success: false, error: 'Type DELETE ALL to confirm' });
  const snap = await db().collection('customProducts').get();
  const deleted = await removeCustomDocs(snap.docs);
  telegramNotify(`🗑 <b>ALL custom products deleted</b>: ${deleted}\nBy ${esc(req.email || 'admin')}`);
  res.json({ success: true, deleted });
}));

// bring back products deleted from the admin panel (every delete keeps a copy in `deletedProducts`)
router.get('/products/deleted', asyncHandler(async (req, res) => {
  const snap = await db().collection('deletedProducts').orderBy('deletedAt', 'desc').limit(1000).get();
  const latest = new Map();
  snap.forEach((d) => { const x = d.data(); if (x.sku && !latest.has(x.sku)) latest.set(x.sku, x); });
  const names = {};
  for (const x of latest.values()) { const n = x.product?.row || x.product?.name || x.sku; names[n] = (names[n] || 0) + 1; }
  res.json({ success: true, count: latest.size, products: Object.entries(names).map(([name, durations]) => ({ name, durations })) });
}));

router.post('/products/restore-deleted', asyncHandler(async (req, res) => {
  const only = Array.isArray(req.body?.rows) ? new Set(req.body.rows.map(String)) : null;   // optional: only these product names
  const snap = await db().collection('deletedProducts').orderBy('deletedAt', 'desc').limit(1000).get();
  const latest = new Map();
  snap.forEach((d) => { const x = d.data(); if (x.sku && x.product && !latest.has(x.sku)) latest.set(x.sku, x.product); });
  let restored = 0, skipped = 0;
  for (const [sku, product] of latest) {
    if (only && !only.has(String(product.row || product.name || sku))) continue;
    const ref = db().collection('customProducts').doc(sku);
    if ((await ref.get()).exists) { skipped++; continue; }
    await ref.set({ ...product, restoredAt: Date.now() });
    restored++;
  }
  invalidateCustomProductCache();
  invalidateMaintenanceCache();
  if (restored) telegramNotify(`♻️ <b>Products restored</b>: ${restored}\nBy ${esc(req.email || 'admin')}`);
  res.json({ success: true, restored, skipped });
}));

// ───────────────────────── PROVIDER PRODUCTS (API fetch) ─────────────────────────
// Reads the supplier's price_list: id, name, duration, device type, status, price_user, price_reseller, price_pro_inr and the
// store price (NRP) that is calculated from them automatically. The admin only picks a product, an image and a download link.
router.get('/provider/products', asyncHandler(async (req, res) => {
  let list;
  try { list = await fetchPriceList(); }
  catch (e) { return res.status(502).json({ success: false, error: String(e.message || e).slice(0, 200) }); }
  const cfg = await getPriceCfg({ fresh: true });
  const inStore = await db().collection('customProducts').where('providerSync', '==', true).get();
  const added = {};
  inStore.forEach((d) => { const x = d.data(); (added[x.pid] = added[x.pid] || []).push(x.apiDuration || x.duration); });
  const products = list.products.map((p) => ({
    id: p.productId, name: p.name, status: p.available ? 'active' : (p.maintenance ? 'maintenance' : p.status), device_type: p.deviceType,
    game_name: p.gameName, link: p.link, image: p.image, inStore: added[p.productId] || [],
    suggestedTags: tagsFromDevice(p.deviceType, p.name),
    durations: flatRows([p], cfg).map((r) => ({ duration: r.duration, price_user: r.price_user, price_reseller: r.price_reseller, price_pro_inr: r.price_pro_inr, price: r.price })),
  }));
  res.json({ success: true, config: cfg, creditRate: list.creditRate, fetchedAt: list.at, products });
}));

router.post('/provider/add', asyncHandler(async (req, res) => {
  const pid = String(req.body?.productId || '').trim();
  const row = String(req.body?.name || '').trim();
  const image = String(req.body?.image || '').trim();
  if (!pid) return res.status(400).json({ success: false, error: 'Pick a provider product' });
  if (!image) return res.status(400).json({ success: false, error: 'Choose an image (upload from gallery or paste a link)' });
  let downloadLink;
  try { downloadLink = normalizeUrlField(req.body?.downloadLink, 'Download link', { maxLen: 500 }); }
  catch (e) { if (e instanceof RuleError) return res.status(e.status).json({ success: false, error: e.message }); throw e; }

  let list;
  try { list = await fetchPriceList({ maxAgeMs: 30_000 }); }
  catch (e) { return res.status(502).json({ success: false, error: String(e.message || e).slice(0, 200) }); }
  const prov = list.products.find((p) => p.productId === pid);
  if (!prov) return res.status(404).json({ success: false, error: `Product ${pid} is not on the provider list` });

  const cfg = await getPriceCfg({ fresh: true });
  const tags = normalizeTags(req.body?.tags);
  const finalTags = tags.length ? tags : normalizeTags(tagsFromDevice(prov.deviceType, prov.name));
  if (!finalTags.length) return res.status(400).json({ success: false, error: `Select at least one tag (${VALID_TAGS.join(', ')})` });

  const wanted = Array.isArray(req.body?.durations) ? req.body.durations.map(String) : [];
  let built;
  try { built = buildStoreDocs({ prov, durations: wanted, row: row || prov.name, image, downloadLink, tags: finalTags, cfg }); }
  catch (e) { return res.status(400).json({ success: false, error: e.message }); }
  if (!built.length) return res.status(400).json({ success: false, error: 'No duration selected' });

  const existing = await loadPidProducts(pid);
  for (const b of built) {
    const clash = findLabelConflict(existing, pid, b.doc.apiDuration);
    if (clash) return res.status(400).json({ success: false, error: `"${b.doc.apiDuration}" of product ${pid} is already in the store (${clash.name})` });
  }
  const batch = db().batch();
  for (const b of built) batch.set(db().collection('customProducts').doc(b.sku), b.doc);
  await batch.commit();
  invalidateCustomProductCache();
  res.json({ success: true, row: row || prov.name, products: built.map((b) => ({ sku: b.sku, ...b.doc })) });
}));

router.post('/provider/sync', asyncHandler(async (req, res) => {
  const r = await syncPricesNow('manual');
  res.status(r.ok ? 200 : 502).json({ success: r.ok, ...r });
}));
// "Re-check now": switch every automatic out-of-stock mark and the API-maintenance flag off; the next purchase finds out again.
router.post('/provider/recheck', asyncHandler(async (req, res) => {
  await loadProviderDown();
  const wasDown = await clearProviderDown();
  const cleared = await clearAutoStock({ force: true });
  res.json({ success: true, apiMaintenanceCleared: wasDown, outOfStockCleared: cleared });
}));
router.get('/provider/config', asyncHandler(async (req, res) => {
  res.json({ success: true, config: await getPriceCfg({ fresh: true }), state: await readPriceSync().catch(() => ({})) });
}));
router.post('/provider/config', asyncHandler(async (req, res) => {
  const b = req.body || {};
  const pick = {};
  for (const k of ['rate', 'userPct', 'resellerPct', 'proPct', 'intervalHours']) if (b[k] !== undefined && b[k] !== '') pick[k] = Number(b[k]);
  if (b.enabled !== undefined) pick.enabled = !!b.enabled;
  res.json({ success: true, config: await savePriceCfg(pick) });
}));

// ───────────────────────── TELEGRAM STORE BOT (token is saved here, never sent back) ─────────────────────────
router.get('/store-bot', asyncHandler(async (req, res) => { res.json({ success: true, ...(await botStatus()) }); }));
router.post('/store-bot', asyncHandler(async (req, res) => {
  const r = await saveBotToken(req.body?.token);
  if (!r.ok) return res.status(400).json({ success: false, error: r.error });
  res.json({ success: true, username: r.username, webhook: r.webhook });
}));
router.post('/store-bot/enabled', asyncHandler(async (req, res) => { await setBotEnabled(!!req.body?.enabled); res.json({ success: true, ...(await botStatus()) }); }));
router.post('/store-bot/webhook', asyncHandler(async (req, res) => {
  const { registerStoreWebhook } = await import('../src/storeBot.js');
  const w = await registerStoreWebhook();
  res.status(w.ok ? 200 : 400).json({ success: !!w.ok, error: w.error || '' });
}));
router.delete('/store-bot', asyncHandler(async (req, res) => { await removeBot(); res.json({ success: true }); }));

export default router;
