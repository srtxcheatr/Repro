// src by SRT X CHEATS. Copy right SRT X CHEATS
// Gets the OLD resellers back. scripts/reseller-to-user.js turned every reseller into a plain "user" and kept no list,
// so this script FINDS the likely ones from what is still stored on each account:
//   - the admin log has a "Reseller" entry (unlock / role change), or
//   - the admin log has ONE deposit of 2000 or more (that deposit was the reseller unlock)
// Only accounts that are still plain users (not managed / sub / pro) are looked at.
//
//   node scripts/restore-resellers.js                      -> dry run: prints who would come back and why
//   node scripts/restore-resellers.js --apply              -> restore them
//   node scripts/restore-resellers.js --uids UID1,UID2 --apply   -> restore exactly these accounts (ignores the search)
//   node scripts/restore-resellers.js --min-deposit 2000   -> change the deposit amount used by the search
import '../src/loadEnv.js';
import { db } from '../src/firebase.js';

const arg = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : null; };
const apply = process.argv.includes('--apply');
const minDeposit = Number(arg('--min-deposit')) > 0 ? Number(arg('--min-deposit')) : 2000;
const only = (arg('--uids') || '').split(',').map((s) => s.trim()).filter(Boolean);

const why = (d) => {
  const log = Array.isArray(d.adminLog) ? d.adminLog : [];
  const note = log.find((e) => /reseller/i.test(String(e?.note || '')) && !/pro\s*reseller/i.test(String(e?.note || '')) && !/sub\s*reseller/i.test(String(e?.note || '')));
  if (note) return `admin log: "${String(note.note).slice(0, 70)}"`;
  const dep = log.find((e) => Number(e?.delta) >= minDeposit);
  if (dep) return `single deposit of ${dep.delta}`;
  return null;
};

const found = [];
if (only.length) {
  for (const uid of only) {
    const s = await db().collection('users').doc(uid).get();
    if (s.exists) found.push({ ref: s.ref, uid, d: s.data(), reason: 'chosen with --uids' });
    else console.log(`no such uid: ${uid}`);
  }
} else {
  const snap = await db().collection('users').where('role', '==', 'user').get();
  for (const doc of snap.docs) {
    const d = doc.data();
    if (d.managed || d.parentUid || d.ban || d.banned) continue;
    const reason = why(d);
    if (reason) found.push({ ref: doc.ref, uid: doc.id, d, reason });
  }
}

console.log(`${found.length} account(s) would return to RESELLER mode${apply ? '' : ' (dry run, add --apply to change them)'}`);
for (const f of found) console.log(` - ${f.uid}  ${f.d.email || ''}  keys:${f.d.totalKeysBought || 0}  ${f.reason}`);

if (apply && found.length) {
  const now = new Date().toISOString();
  let batch = db().batch(), n = 0;
  for (const f of found) {
    const log = Array.isArray(f.d.adminLog) ? f.d.adminLog : [];
    batch.set(f.ref, {
      role: 'reseller', resellerRestoredAt: now,
      adminLog: [...log, { delta: 0, note: 'Reseller mode restored (restore-resellers script)', resultingBalance: Number(f.d.balance || 0), at: now }],
    }, { merge: true });
    if (++n % 300 === 0) { await batch.commit(); batch = db().batch(); }
  }
  await batch.commit();
  console.log(`done: ${n} account(s) are RESELLER again. Restart the backend so cached user docs reload.`);
}
process.exit(0);
