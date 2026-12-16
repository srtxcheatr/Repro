// Pro login: username + password -> Firebase custom token. Public route (no Firebase token needed yet).
import express from 'express';
import crypto from 'node:crypto';
import admin from 'firebase-admin';
import { asyncHandler } from '../src/asyncHandler.js';
import { db, getFirebaseApp, userCors } from '../src/firebase.js';
import { rateLimit } from '../src/security.js';
import { verifyPassword, normUsername } from '../src/managedAccounts.js';
import { recordFailure } from '../src/ipBlock.js';

const router = express.Router();
router.use(userCors);

// Every failed pro login blocks the visitor's IP for 15 minutes (whole site, see src/ipBlock.js).
const denied = (res, req) => {
  const b = recordFailure(req.ip);
  return res.status(401).json({
    success: false, code: 'DENIED', error: 'Access denied.',
    requestId: b ? b.requestId : crypto.randomBytes(4).toString('hex').slice(0, 7),   // only shown on the 403 look-alike screen
    ...(b ? { blocked: true, until: b.until, serverNow: Date.now() } : {}),
  });
};

router.post('/login', rateLimit({ windowMs: 10 * 60_000, max: 20, name: 'pro-login' }), asyncHandler(async (req, res) => {
  const username = normUsername(req.body?.username);
  const password = String(req.body?.password || '');
  if (!username || !password || password.length > 200) return denied(res, req);

  const snap = await db().collection('proLogins').doc(username).get();
  const rec = snap.exists ? snap.data() : null;
  const ok = await verifyPassword(password, rec);          // same work whether or not the username exists
  if (!ok || rec.disabled) return denied(res, req);

  const u = await db().collection('users').doc(rec.uid).get();
  if (!u.exists) return denied(res, req);
  const d = u.data();
  if (d.ban || d.banned || d.requestStatus === 'Banned') return denied(res, req);

  getFirebaseApp();
  const token = await admin.auth().createCustomToken(rec.uid, { managed: true });
  db().collection('proLogins').doc(username).set({ lastLoginAt: new Date().toISOString() }, { merge: true }).catch(() => {});
  res.json({ success: true, token });
}));

export default router;
