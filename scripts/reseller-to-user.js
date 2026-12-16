// One-time migration: every account whose mode is "reseller" becomes a plain "user" (reseller mode was removed).
//   node scripts/reseller-to-user.js          -> dry run (only counts)
//   node scripts/reseller-to-user.js --apply  -> do it
import '../src/loadEnv.js';
import { db } from '../src/firebase.js';

const apply = process.argv.includes('--apply');
const snap = await db().collection('users').where('role', '==', 'reseller').get();
console.log(`${snap.size} reseller account(s) found${apply ? '' : ' (dry run, add --apply to change them)'}`);
if (apply) {
  let batch = db().batch(), n = 0;
  for (const d of snap.docs) {
    batch.update(d.ref, { role: 'user' });
    if (++n % 400 === 0) { await batch.commit(); batch = db().batch(); }
  }
  await batch.commit();
  console.log(`done: ${n} account(s) are now "user". Restart the backend so cached user docs reload.`);
}
process.exit(0);
