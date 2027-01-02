// Public live feed of REAL sales and approved balance loads. Everything personal is masked on the server.
import express from 'express';
import { db } from '../src/firebase.js';

const router = express.Router();
const mask = (s, n) => (s ? String(s).slice(0, n) + '******' : '');
const email = (s) => { const [a, b] = String(s || '').split('@'); return b ? mask(a, 3) + '@' + b : ''; };
let memo = { at: 0, items: [] };

async function build() {
  const [sales, loads] = await Promise.all([
    db().collection('sales').orderBy('at', 'desc').limit(10).get(),
    db().collection('topupQr').orderBy('resolvedAt', 'desc').limit(30).get(),
  ]);
  const rows = [...sales.docs.map((d) => ({ ...d.data(), kind: 'sale' })),
    ...loads.docs.map((d) => d.data()).filter((x) => /approv|load|success/i.test(x.status)).map((x) => ({ ...x, at: x.resolvedAt, kind: 'load' }))];
  return Promise.all(rows.map(async (x) => {
    const u = x.uid ? (await db().collection('users').doc(x.uid).get()).data() || {} : {};
    const who = { at: new Date(x.at).getTime(), Name: String(u.profileName || 'Customer').split(' ')[0], Gmail: email(u.email || x.email), Number: mask(u.profilePhone, 2), Role: String(u.role || x.role || 'user').replace('_', ' ') };
    return x.kind === 'load'
      ? { ...who, Type: 'Balance load', Amount: x.amount + ' NRP' }
      : { ...who, Method: /api/i.test(x.via) ? 'API' : 'Dashboard', Product: x.row || x.name, Key: mask([].concat(x.keys || [])[0], 3), Duration: x.duration, Price: (x.revenue ?? x.total) + ' NRP' };
  })).then((l) => l.sort((a, b) => b.at - a.at));
}

router.get('/', async (req, res) => {
  try {
    if (Date.now() - memo.at > 60000) memo = { at: Date.now(), items: await build() };
    res.json({ success: true, items: memo.items });
  } catch (e) { console.error('[live]', e.message); res.status(500).json({ success: false, items: [] }); }
});
export default router;
