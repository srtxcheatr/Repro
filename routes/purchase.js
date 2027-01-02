import { rateLimit } from '../src/security.js';
// src by SRT X CHEATS. Copy right SRT X CHEATS
import { r2 } from '../src/pricing.js';
import express from 'express';
import crypto from 'crypto';
import admin from 'firebase-admin';
// src by SRT X CHEATS. Copy right SRT X CHEATS
import { asyncHandler } from '../src/asyncHandler.js';
import { db, requireFirebaseUid, userCors } from '../src/firebase.js';
import { catalogFind, getMaintenanceForSku, findCustomProductFresh, adjustCustomStock } from '../src/srt_storage_product.js';
import { telegramNotify, telegramFormat } from '../src/telegram.js';
import { fetchRealKey } from '../src/upstream.js';
import { refreshForPurchase } from '../src/providerPricing.js';
import { referrerOf, withReferralFee, creditReferrerInTx, roleCanRefer } from '../src/referral.js';
import { logSale } from '../src/autoPrice.js';
import { takeKeyInTx } from '../src/stockKeys.js';
// src by SRT X CHEATS. Copy right SRT X CHEATS
import { invalidateUserDoc } from '../src/userCache.js';
import { leaderboardCache } from '../src/sharedCaches.js';

const router = express.Router();
router.use(userCors);
// src by SRT X CHEATS. Copy right SRT X CHEATS
router.use(requireFirebaseUid);
router.use(rateLimit({ windowMs: 60_000, max: 30, name: 'purchase-user', keyFn: (req) => req.uid }));

// Every purchase alert goes to the purchase-logs bot (TELEGRAM_PURCHASE_BOT_TOKEN / _CHAT_ID);
// it falls back to the general bot until those are set.
const notifyPurchase = (title, fields) => telegramNotify(telegramFormat(title, fields), 'purchase');

const jobs = new Map();
const JOB_TTL_MS = 3 * 60 * 1000;

// src by SRT X CHEATS. Copy right SRT X CHEATS
function setJob(jobId, patch) {
  const existing = jobs.get(jobId) || {};
  jobs.set(jobId, { ...existing, ...patch });
}

// src by SRT X CHEATS. Copy right SRT X CHEATS
const startHandler = async (req, res) => {
  const sku = String(req.body?.sku || '');
  const buyerName = String(req.body?.name || '').trim();
  const buyerWa = String(req.body?.waNum || '').trim();
  const androidId = req.body?.android_id ? String(req.body.android_id).trim() : null;
// src by SRT X CHEATS. Copy right SRT X CHEATS

  if (!sku) {
    return res.status(400).json({ success: false, error: 'Missing product selection. Please pick a duration and try again.' });
  }

  // src by SRT X CHEATS. Copy right SRT X CHEATS
  let product = catalogFind(sku);
  if (!product) {
    product = await findCustomProductFresh(sku);
  }
  if (!product) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    return res.status(400).json({ success: false, error: 'Unknown product' });
  }

  const liveStatus = await getMaintenanceForSku(sku);
  if (product.maintenance || liveStatus.maintenance) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    return res.status(409).json({
      success: false,
      error: liveStatus.maintenanceMessage || product.maintenanceMessage || 'This product is currently under maintenance.',
    });
  }
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (product.outOfStock || liveStatus.outOfStock) {
    return res.status(409).json({
      success: false,
      error: liveStatus.outOfStockMessage || product.outOfStockMessage || 'This duration is currently out of stock.',
    });
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  }
  if (product.type === 'manual') {
    return res.status(400).json({ success: false, error: 'This product is ordered via WhatsApp, not instant checkout.' });
  }
  if (product.stockMode && !(Number(product.stock) > 0)) {
    return res.status(409).json({ success: false, error: 'This duration is currently out of stock.' });
  }

  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (product.requiresAndroidId && !androidId) {
    return res.status(400).json({ success: false, error: 'Android ID is required for this product' });
  }

  {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const userSnap = await db().collection('users').doc(req.uid).get();
    const userData = userSnap.exists ? userSnap.data() : {};
    const role = userData.role || 'user';
    const balance = Number(userData.balance || 0);

    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const bannedUntil = Number(userData.checkoutBanUntil || 0);
    if (bannedUntil > Date.now()) {
      return res.status(403).json({
        success: false,
        code: 'CHECKOUT_BANNED',
        // src by SRT X CHEATS. Copy right SRT X CHEATS
        error: 'Too many purchase attempts with insufficient balance. Please wait before trying again.',
        bannedUntil,
      });
    }

    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const opts = { profitPercent: userData.profitPercent };
    let roleProduct = catalogFind(sku, role, opts) || await findCustomProductFresh(sku, role, opts) || product;
    const basePriceQ = Math.round(Number(roleProduct.price) * 100) / 100;
    const realPrice = (await referrerOf({ ...userData, role })) ? withReferralFee(basePriceQ).total : basePriceQ;   // referred buyer: own price + 1 %

    if (balance < realPrice) {
      const strikes = Number(userData.lowBalanceStrikes || 0) + 1;
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      const updates = { lowBalanceStrikes: strikes };

      let justBanned = false;
      if (strikes >= 2) {
        updates.checkoutBanUntil = Date.now() + 60 * 60 * 1000;
        // src by SRT X CHEATS. Copy right SRT X CHEATS
        updates.lowBalanceStrikes = 0;
        justBanned = true;
      }
      await db().collection('users').doc(req.uid).set(updates, { merge: true });
      invalidateUserDoc(req.uid, { history: false });
// src by SRT X CHEATS. Copy right SRT X CHEATS

      if (justBanned) {
        notifyPurchase('Checkout Banned (1h)', {
          username: userData.profileName || req.email, email: userData.email || req.email,
          phone: userData.profilePhone || '', product: roleProduct.name || sku,
          // src by SRT X CHEATS. Copy right SRT X CHEATS
          price: realPrice, uid: req.uid, status: 'failed',
          others: `2nd insufficient-balance attempt — banned until ${new Date(updates.checkoutBanUntil).toISOString()} (role: ${role})`,
        });
        return res.status(403).json({
          success: false,
          // src by SRT X CHEATS. Copy right SRT X CHEATS
          code: 'CHECKOUT_BANNED',
          error: 'Too many purchase attempts with insufficient balance. Please wait before trying again.',
          bannedUntil: updates.checkoutBanUntil,
        });
      }
// src by SRT X CHEATS. Copy right SRT X CHEATS

      return res.status(402).json({
        success: false,
        code: 'INSUFFICIENT_BALANCE',
        error: "You have 0 balance and can't purchase any product. Please top up first then try again.",
        // src by SRT X CHEATS. Copy right SRT X CHEATS
        balance, required: realPrice,
      });
    }

    if (Number(userData.lowBalanceStrikes || 0) > 0) {
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      await db().collection('users').doc(req.uid).set({ lowBalanceStrikes: 0 }, { merge: true });
      invalidateUserDoc(req.uid, { history: false });
    }
  }

  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const jobId = crypto.randomUUID();
  setJob(jobId, {
    uid: req.uid,
    percent: 0,
    label: 'Queued...',
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    done: false,
    createdAt: Date.now(),
    androidId,
  });
  setTimeout(() => jobs.delete(jobId), JOB_TTL_MS);
// src by SRT X CHEATS. Copy right SRT X CHEATS

  res.json({ success: true, jobId });

  runCheckoutJob(jobId, req.uid, req.email, sku, buyerName, buyerWa, androidId);
};
router.post('/checkout/start', asyncHandler(startHandler));

// Used by the Telegram store bot: the SAME checks, balance rules and purchase job as the website, without an HTTP request.
// Returns { status, body } exactly like the route would answer.
export function startCheckoutDirect(uid, email, body) {
  return new Promise((resolve, reject) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ status: this.statusCode, body: b }); return this; } };
    startHandler({ uid, email, body: body || {} }, res).catch(reject);
  });
}
export const getCheckoutJob = (jobId) => jobs.get(jobId);
// src by SRT X CHEATS. Copy right SRT X CHEATS

router.get('/checkout/status/:jobId', asyncHandler(async (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) {
    return res.status(404).json({ success: false, error: 'Job not found or expired', done: true });
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  }
  if (job.uid !== req.uid) {
    return res.status(403).json({ success: false, error: 'Not your job', done: true });
  }
  res.json({
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    percent: job.percent,
    label: job.label,
    done: job.done,
    success: job.success ?? null,
    key: job.key,
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    newBalance: job.newBalance,
    entry: job.entry,
    error: job.error,
  });
}));
// src by SRT X CHEATS. Copy right SRT X CHEATS

async function runCheckoutJob(jobId, uid, email, sku, buyerName, buyerWa, androidId) {
  const userRef = db().collection('users').doc(uid);

  setJob(jobId, { percent: 5, label: 'Checking request...' });
// src by SRT X CHEATS. Copy right SRT X CHEATS

  let role = 'user';
  let product = null;
  let realPrice = 0;
  let parentUid = '';
  let proBase = 0;          // sub reseller: the PRO price that belongs to the dashboard owner
  let basePrice = 0;        // the buyer's own price; a REFERRED buyer pays basePrice + 1 % (realPrice = what is charged)
  let refUid = '';          // who invited this buyer (gets the 1 %)
  let opts = {};

  // src by SRT X CHEATS. Copy right SRT X CHEATS
  try {
    const roleSnap = await userRef.get();
    role = roleSnap.exists ? (roleSnap.data().role || 'user') : 'user';
    if (role === 'sub_reseller') parentUid = String(roleSnap.data().parentUid || '');
    opts = { profitPercent: roleSnap.exists ? roleSnap.data().profitPercent : undefined };
    const refInfo = roleSnap.exists ? await referrerOf({ ...roleSnap.data(), role }) : null;
    refUid = refInfo ? refInfo.uid : '';
    product = catalogFind(sku, role, opts);
    if (!product) {
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      product = await findCustomProductFresh(sku, role, opts);
    }
    if (!product) {
      throw new Error('Unknown product');
    }
    // PRICE CHECK FIRST: read the provider price list, find this pid, update the price of ALL its durations for every mode,
    // then work with the fresh price for this buyer's mode. Only after that the balance is checked and the key is bought.
    if (product.providerSync === true) {
      setJob(jobId, { percent: 12, label: 'Checking price list...' });
      const chk = await refreshForPurchase(product.pid);
      if (chk.ok === false) throw new Error(chk.error);
      if (!chk.skipped) {
        setJob(jobId, { percent: 16, label: 'Updating prices...' });
        const again = await findCustomProductFresh(sku, role, opts);
        if (!again) throw new Error('Unknown product');
        product = again;
        if (!chk.stale && product.providerMissing === true) throw new Error('This duration is currently unavailable. Please try again later.');
        if (chk.available === false) throw new Error('This product is currently under maintenance.');
      }
    }
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    basePrice = Math.round(Number(product.price) * 100) / 100;
    realPrice = refUid ? withReferralFee(basePrice).total : basePrice;   // referred buyer: own price + 1 %
    proBase = Number(product.proBasePrice) || 0;

    const liveStatus = await getMaintenanceForSku(sku);
    if (product.maintenance || liveStatus.maintenance) {
      throw new Error(liveStatus.maintenanceMessage || product.maintenanceMessage || 'This product is currently under maintenance.');
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    }
    if (product.outOfStock || liveStatus.outOfStock) {
      throw new Error(liveStatus.outOfStockMessage || product.outOfStockMessage || 'This duration is currently out of stock.');
    }
    if (product.type === 'manual') {
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      throw new Error('This product is ordered via WhatsApp, not instant checkout.');
    }

    if (product.requiresAndroidId && !androidId) {
      throw new Error('Android ID is required for this product');
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    }

    setJob(jobId, { percent: 20, label: 'Checking product...' });

    notifyPurchase('Purchase attempt', {
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      username: buyerName || email, email, phone: buyerWa, product: product.name,
      duration: product.duration, price: realPrice, uid, status: 'attempt',
      others: `role: ${role}`,
    });

    // src by SRT X CHEATS. Copy right SRT X CHEATS
    setJob(jobId, { percent: 35, label: 'Checking balance...' });

    let bought = null; // a transaction retry must never buy a second key
    let fresh = null;
    const result = await db().runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      const parentRef = role === 'sub_reseller' && parentUid ? db().collection('users').doc(parentUid) : null;
      const parentSnap = parentRef ? await tx.get(parentRef) : null;   // all reads happen before any write
      const refRef = refUid ? db().collection('users').doc(refUid) : null;
      const refSnap = refRef ? await tx.get(refRef) : null;
      const refOk = !!(refSnap && refSnap.exists && roleCanRefer(refSnap.data()));
      const feeOf = (b) => (refOk ? withReferralFee(b).fee : 0);
      let fee = feeOf(basePrice);
      realPrice = Math.round((basePrice + fee) * 100) / 100;
      const currentBalance = snap.exists ? Number(snap.data().balance || 0) : 0;
// src by SRT X CHEATS. Copy right SRT X CHEATS

      if (currentBalance < realPrice) {
        throw new Error('Please top up first then trying 🙏');
      }

      // src by SRT X CHEATS. Copy right SRT X CHEATS
      setJob(jobId, { percent: 55, label: product.stockMode ? 'Picking your key...' : 'Connecting to server...' });
      let key;
      let taken = null;
      if (product.stockMode) {
        // Manual stock: reads must come before writes inside the transaction.
        taken = await takeKeyInTx(tx, sku);
        if (!taken) throw new Error('This duration is currently out of stock.');
        key = taken.key;
      } else {
        if (!bought) {
          bought = await fetchRealKey(sku, product, androidId);
          fresh = await findCustomProductFresh(sku, role, opts).catch(() => null);
          // charge the live price, even if the balance goes below zero (key is already bought)
          if (Number(fresh?.price) > 0) { basePrice = Math.round(Number(fresh.price) * 100) / 100; fee = feeOf(basePrice); realPrice = Math.round((basePrice + fee) * 100) / 100; proBase = Number(fresh.proBasePrice) || proBase; }
        }
        key = bought;
      }
      setJob(jobId, { percent: 80, label: product.stockMode ? 'Key reserved...' : 'Server connected...' });

      setJob(jobId, { percent: 90, label: 'Finalizing order...' });
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      const newBalance = Math.round((currentBalance - realPrice) * 100) / 100;
      const historyEntry = {
        at: new Date().toISOString(), sku, row: product.row, name: product.name, duration: product.duration,
        price: realPrice, key, buyerName, buyerWa, ...(fee ? { refFee: fee } : {}),
      };
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      const purchaseHistory = snap.exists ? (snap.data().purchaseHistory || []) : [];
      purchaseHistory.push(historyEntry);

      if (taken) taken.consume();
      // SUB RESELLER: the pro price stays with the dashboard owner, the pro's margin goes to the pro.
      let profit = 0;
      if (parentRef && proBase > 0 && realPrice > proBase) {
        const pd = parentSnap && parentSnap.exists ? parentSnap.data() : null;
        if (pd && ['pro_reseller','pro_admin'].includes(pd.role)) {
          profit = r2(realPrice - proBase);
          const pAfter = r2(Number(pd.balance || 0) + profit);
          const subName = snap.data().profileName || snap.data().loginName || 'sub reseller';
          tx.set(parentRef, {
            balance: pAfter, subEarnings: r2(Number(pd.subEarnings || 0) + profit),
            adminLog: [...(pd.adminLog || []), { delta: profit, note: `Sub reseller profit - ${subName} bought ${product.name} ${product.duration || ''} (paid ${realPrice}, base ${proBase}, ${snap.data().profitPercent}%)`, resultingBalance: pAfter, at: new Date().toISOString() }],
          }, { merge: true });
        }
      }
      // REFER & EARN: the extra 1 % goes to the person who invited this buyer (same transaction)
      if (fee > 0 && refOk) creditReferrerInTx(tx, refRef, refSnap.data(), { fee, buyerName: buyerName || snap.data().profileName || email, what: `${product.name} ${product.duration || ''}`.trim(), price: realPrice });
      tx.set(userRef, {
        ...(fee > 0 && refOk ? { referralFeePaid: r2(Number(snap.data().referralFeePaid || 0) + fee) } : {}),
        ...(profit ? { profitGenerated: r2(Number(snap.data().profitGenerated || 0) + profit) } : {}),
        balance: newBalance, purchaseHistory,
        // src by SRT X CHEATS. Copy right SRT X CHEATS
        totalKeysBought: admin.firestore.FieldValue.increment(1),
        totalSpent: admin.firestore.FieldValue.increment(realPrice),
      }, { merge: true });
      return { key, newBalance, currentBalance, entry: historyEntry, profit, fee: refOk ? fee : 0 };
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    });
    // The key is already paid for and saved at this point - a cache hiccup must never turn
    // a successful purchase into "Purchase rejected" or skip the success alert below.
    try { if (product.stockMode) adjustCustomStock(sku, -1); invalidateUserDoc(uid); if (result.profit && parentUid) invalidateUserDoc(parentUid, { history: false, balance: true }); if (result.fee && refUid) invalidateUserDoc(refUid, { history: false, balance: true }); leaderboardCache.invalidate(); } catch (e) { console.error('[purchase] cache invalidate failed', e?.message || e); }

    // owner revenue: for a sub reseller only the pro price counts (the margin belongs to the pro)
    await logSale({ uid, email, sku, product, role: role === 'sub_reseller' ? 'pro_reseller' : role, total: realPrice - (result.profit || 0) - (result.fee || 0), costNpr: fresh?.costNpr, keys: [result.key] });

    setJob(jobId, { percent: 100, label: 'Delivered!', done: true, success: true, key: result.key, newBalance: result.newBalance, entry: result.entry });
// src by SRT X CHEATS. Copy right SRT X CHEATS

    notifyPurchase('Purchase success', {
      username: buyerName || email, email, phone: buyerWa, product: product.name,
      duration: product.duration, price: realPrice, key: result.key, uid, status: 'success',
      balanceBefore: result.currentBalance, balanceAfter: result.newBalance,
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    });
  } catch (e) {
    setJob(jobId, { percent: 100, done: true, success: false, error: e.message, label: 'Failed' });

    notifyPurchase('Purchase rejected', {
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      username: buyerName || email, email, phone: buyerWa, product: product ? product.name : sku,
      duration: product ? product.duration : '', price: realPrice, uid, status: 'failed',
      others: `${e.message} (role: ${role})`,
    });
  }
// src by SRT X CHEATS. Copy right SRT X CHEATS
}

export default router;
