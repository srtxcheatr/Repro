// Username + password accounts ("Pro login"): PRO RESELLER ids (bought for 800 diamonds or created by the admin)
// and SUB RESELLER ids (created by a pro). Each one is a normal users/{uid} document; the login lives in
// proLogins/{username}. A correct login is exchanged for a Firebase custom token, so every other route keeps
// working with the usual Firebase ID token.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import admin from 'firebase-admin';
import { db, getFirebaseApp } from './firebase.js';

const scrypt = promisify(crypto.scrypt);
const SCRYPT_LEN = 64;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(password), salt, SCRYPT_LEN);
  return { salt: salt.toString('hex'), hash: key.toString('hex') };
}

export async function verifyPassword(password, rec) {
  const salt = Buffer.from(String(rec?.salt || '00'.repeat(16)), 'hex');
  const want = Buffer.from(String(rec?.hash || '00'.repeat(SCRYPT_LEN)), 'hex');
  const got = await scrypt(String(password), salt, SCRYPT_LEN);
  return want.length === got.length && crypto.timingSafeEqual(want, got) && !!rec;   // always does the full work
}

export const normUsername = (v) => String(v || '').trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 24);
export const validUsername = (u) => /^[a-z0-9][a-z0-9_.-]{3,23}$/.test(u);

const A = 'abcdefghjkmnpqrstuvwxyz23456789';
const rnd = (n, alphabet = A) => Array.from(crypto.randomBytes(n), (b) => alphabet[b % alphabet.length]).join('');
export const randomPassword = () => rnd(10, 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789');
const randomUsername = (prefix) => `${prefix}_${rnd(6)}`;

// Creates the login + the users document. Throws Error('USERNAME_TAKEN') for a taken wished username.
// kind: 'pro' | 'sub'.   Returns { uid, username, password }.
export async function createManagedAccount({ kind, username, password, name, balance = 0, parentUid = '', ownerUid = '', profitPercent = null, createdBy = '' }) {
  getFirebaseApp();
  const wished = normUsername(username);
  if (username && !validUsername(wished)) throw Object.assign(new Error('Username must be 4-24 letters, numbers, dot, dash or underscore.'), { status: 400 });
  const pw = String(password || '') || randomPassword();
  if (pw.length < 6) throw Object.assign(new Error('Password must be at least 6 characters.'), { status: 400 });
  const { salt, hash } = await hashPassword(pw);
  const uid = 'mg_' + crypto.randomBytes(12).toString('hex');
  const now = new Date().toISOString();

  let login = '';
  for (let i = 0; i < 8 && !login; i++) {
    const cand = wished || randomUsername(kind === 'sub' ? 'sub' : 'pro');
    try {
      await db().collection('proLogins').doc(cand).create({ uid, kind, salt, hash, disabled: false, createdAt: now, createdBy });
      login = cand;
    } catch (e) {
      const exists = e && (e.code === 6 || /already exists/i.test(String(e.message)));
      if (!exists) throw e;
      if (wished) throw Object.assign(new Error('USERNAME_TAKEN'), { status: 409 });
    }
  }
  if (!login) throw new Error('Could not allocate a username, try again.');

  const doc = {
    email: '', role: kind === 'sub' ? 'sub_reseller' : 'pro_reseller',
    profileName: String(name || '').trim().slice(0, 60) || login, profilePhone: '', tiktokName: '', tiktokUser: '', panelLink: '', avatarUrl: '',
    requestStatus: 'Active', adminMessage: 'Welcome! Pay via eSewa or Balance to get your key 🔑',
    balance: Number(balance) || 0, adminLog: Number(balance) > 0 ? [{ delta: Number(balance), note: 'Opening balance (account created)', resultingBalance: Number(balance), at: now }] : [], purchaseHistory: [], totalKeysBought: 0, totalSpent: 0, createdAt: now,
    managed: true, loginName: login, createdVia: createdBy || 'admin',
  };
  if (kind === 'sub') { doc.parentUid = parentUid; doc.profitPercent = profitPercent ?? 10; doc.profitGenerated = 0; }
  else {
    if (ownerUid) doc.ownerUid = ownerUid;
    doc.proReseller = { status: 'active', activatedAt: now, manual: true };
  }
  try {
    await db().collection('users').doc(uid).set(doc);
    try { await admin.auth().createUser({ uid, displayName: doc.profileName }); } catch (_) { /* custom-token sign-in creates it anyway */ }
  } catch (e) {
    await db().collection('proLogins').doc(login).delete().catch(() => {});
    throw e;
  }
  return { uid, username: login, password: pw };
}

export async function resetPassword(uid) {
  const u = await db().collection('users').doc(uid).get();
  const login = u.exists ? u.data().loginName : '';
  if (!login) return null;
  const password = randomPassword();
  const { salt, hash } = await hashPassword(password);
  await db().collection('proLogins').doc(login).set({ salt, hash, passwordChangedAt: new Date().toISOString() }, { merge: true });
  return { username: login, password };
}

export async function setLoginDisabled(uid, disabled) {
  const u = await db().collection('users').doc(uid).get();
  const login = u.exists ? u.data().loginName : '';
  if (!login) return false;
  await db().collection('proLogins').doc(login).set({ disabled: !!disabled }, { merge: true });
  return true;
}
