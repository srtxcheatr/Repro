import { getIps, setIpBlocked, flushIps } from '../src/apiIp.js';
import { getProviders, dailyCap, usedToday } from '../src/keyReset.js';
import { takeKeySlot, limitText } from '../src/keyLimits.js';
// src by SRT X CHEATS. Copy right SRT X CHEATS
import { isResellerTier } from '../src/proTier.js';
import express from 'express';
import { asyncHandler } from '../src/asyncHandler.js';
import { db, requireFirebaseUid, userCors } from '../src/firebase.js';
// src by SRT X CHEATS. Copy right SRT X CHEATS
import { rateLimit } from '../src/security.js';
import { generatePiCredentials, generateCredentials, getApiSettings, encryptSecret, decryptSecret, canRevealKeys } from '../src/apiClients.js';
import { listApiProducts, listPiProducts, PI_MARKUP_PERCENT } from '../src/resellerApiCatalog.js';
import { telegramNotify, esc } from '../src/telegram.js';

// src by SRT X CHEATS. Copy right SRT X CHEATS
const router = express.Router();
router.use(userCors);
router.use(requireFirebaseUid);

export const API_PATH = '/api/reseller/v1';
// src by SRT X CHEATS. Copy right SRT X CHEATS

const requireReseller = asyncHandler(async (req, res, next) => {
  const snap = await db().collection('users').doc(req.uid).get();
  const data = snap.exists ? snap.data() : {};
  if (!isResellerTier(data.role || 'user')) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    return res.status(403).json({
      success: false, code: 'NOT_RESELLER',
      error: 'The reseller API is only available to reseller accounts.',
    });
  }
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  req.userData = data;
  next();
});

router.get('/overview', requireReseller, asyncHandler(async (req, res) => {
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const clientRef = db().collection('apiClients').doc(req.uid);
  const [settings, clientSnap, products, ordersSnap] = await Promise.all([
    getApiSettings(),
    clientRef.get(),
    listApiProducts(req.userData.role || 'reseller'),
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    db().collection('users').doc(req.uid).collection('apiOrders').orderBy('createdAt', 'desc').limit(15).get(),
  ]);

  const c = clientSnap.exists ? clientSnap.data() : null;
  res.json({
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    success: true,
    api: { enabled: settings.enabled, path: API_PATH, maxQuantity: 100 },
    balance: Number(req.userData.balance || 0),
    credentials: c
      ? { exists: true, prefix: c.prefix, createdAt: c.createdAt, lastUsedAt: c.lastUsedAt || null, disabled: !!c.disabled,
          // src by SRT X CHEATS. Copy right SRT X CHEATS
          revealable: !!(c.apiKeyEnc && c.masterKeyEnc && canRevealKeys()) }
      : { exists: false },
    products: products.map((p) => ({
      name: p.row, pid: p.pid, duration: p.label, price: p.price,
      status: p.status, requiresAndroidId: p.requiresAndroidId, stock: p.stock,
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    })),
    orders: ordersSnap.docs.map((d) => {
      const o = d.data();
      return {
        orderId: o.orderId, status: o.status, product: o.productRow, pid: o.pid, duration: o.durationLabel,
        // src by SRT X CHEATS. Copy right SRT X CHEATS
        quantity: o.quantity, delivered: o.delivered || 0, charged: o.charged || 0, refunded: o.refunded || 0,
        keys: o.keys || [], createdAt: o.createdAt,
      };
    }),
  });
// src by SRT X CHEATS. Copy right SRT X CHEATS
}));

router.post('/credentials', rateLimit({ windowMs: 60_000, max: 6, name: 'api-credentials' }), requireReseller, asyncHandler(async (req, res) => {
  const settings = await getApiSettings();
  if (!settings.enabled) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    return res.status(503).json({ success: false, code: 'API_OFFLINE', error: 'The reseller API is temporarily offline.' });
  }

  if (!(await takeKeySlot(req.uid, 'api'))) return res.status(429).json({ success: false, code: 'KEY_LIMIT', error: limitText('api') });
  const creds = generateCredentials();
  const clientRef = db().collection('apiClients').doc(req.uid);
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  let regenerated = false;
  let blocked = false;

  await db().runTransaction(async (tx) => {
    blocked = false;
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    const snap = await tx.get(clientRef);
    const old = snap.exists ? snap.data() : null;
    if (old?.disabled) { blocked = true; return; }
    regenerated = !!old;
    tx.set(clientRef, {
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      uid: req.uid,
      email: req.userData.email || req.email || '',
      apiKeyHash: creds.apiKeyHash,
      masterKeyHash: creds.masterKeyHash,
      prefix: creds.prefix,
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      apiKeyEnc: encryptSecret(creds.apiKey),
      masterKeyEnc: encryptSecret(creds.masterKey),
      createdAt: old?.createdAt || Date.now(),
      regeneratedAt: old ? Date.now() : null,
      lastUsedAt: null,
      // src by SRT X CHEATS. Copy right SRT X CHEATS
      disabled: false,
    });
  });

  if (blocked) {
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    return res.status(403).json({ success: false, code: 'API_DISABLED', error: 'API access for this account has been disabled. Please contact support.' });
  }

  telegramNotify(
    `🔑 <b>API CREDENTIALS ${regenerated ? 'REGENERATED' : 'CREATED'}</b>\n` +
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    `✉️ ${esc(req.userData.email || req.email || '—')}\n🆔 <code>${esc(req.uid)}</code>`, 'reseller');

  res.json({
    success: true, regenerated,
    apiKey: creds.apiKey, masterKey: creds.masterKey, prefix: creds.prefix,
    // src by SRT X CHEATS. Copy right SRT X CHEATS
    revealable: canRevealKeys(),
  });
}));

router.get('/credentials/reveal', rateLimit({ windowMs: 60_000, max: 20, name: 'api-reveal' }), requireReseller, asyncHandler(async (req, res) => {
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  const snap = await db().collection('apiClients').doc(req.uid).get();
  if (!snap.exists) {
    return res.status(404).json({ success: false, code: 'NO_CREDENTIALS', error: 'Generate your API keys first.' });
  }
  const c = snap.data();
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (c.disabled) {
    return res.status(403).json({ success: false, code: 'API_DISABLED', error: 'API access for this account has been disabled. Please contact support.' });
  }
  const apiKey = decryptSecret(c.apiKeyEnc);
  const masterKey = decryptSecret(c.masterKeyEnc);
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  if (!apiKey || !masterKey) {
    return res.status(409).json({
      success: false, code: 'NOT_REVEALABLE',
      error: 'Your keys can no longer be displayed. Tap Re-generate to get a new pair.',
    });
  // src by SRT X CHEATS. Copy right SRT X CHEATS
  }
  res.json({ success: true, apiKey, masterKey });
}));

// ───────────── PI KEY (all roles: user / reseller / pro_reseller) ─────────────
export const PI_API_PATH = '/api/pi/v1';

const loadUser = asyncHandler(async (req, res, next) => {
  const snap = await db().collection('users').doc(req.uid).get();
  req.userData = snap.exists ? snap.data() : {};
  next();
});

router.get('/panel', requireReseller, asyncHandler(async (req, res) => {
  const u = (await db().collection('users').doc(req.uid).get()).data() || {};
  const cap = dailyCap(u.role || 'reseller');
  const [providers, used, ips] = await Promise.all([getProviders().catch(() => []), usedToday(req.uid), flushIps().then(() => getIps(req.uid))]);
  res.json({ success: true, providers, limit: cap, used, left: Math.max(0, cap - used), ips });
}));
router.post('/ip', rateLimit({ windowMs: 60_000, max: 30, name: 'api-ip' }), requireReseller, asyncHandler(async (req, res) => {
  const ip = String(req.body?.ip || '');
  if (!/^[0-9a-fA-F.:]{3,45}$/.test(ip)) return res.status(400).json({ success: false, error: 'Invalid IP.' });
  await setIpBlocked(req.uid, ip, req.body?.blocked === true);
  res.json({ success: true });
}));

export default router;
// src by SRT X CHEATS. Copy right SRT X CHEATS
