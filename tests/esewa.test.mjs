// eSewa auto-verified deposit: parsing, matching, no double credit, ambiguity, cancel
import assert from 'node:assert/strict';
process.env.FIREBASE_SERVICE_ACCOUNT_JSON = '{}';
process.env.ESEWA_WEBHOOK_SECRET = 'testsecret'; process.env.ESEWA_ID = '9800000000';
import admin from 'firebase-admin';
import { fakeDb } from './fakeDb.mjs';
const d = fakeDb();
admin.initializeApp = () => ({}); admin.credential = { cert: () => ({}) }; admin.firestore = () => d;
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1, chat: { id: 0 } } }) });
const m = await import('../src/esewaAuto.js');
const U = (id, extra = {}) => d.collection('users').doc(id).set({ email: id + '@x.com', balance: 0, ...extra });
const bal = async (id) => (await d.collection('users').doc(id).get()).data().balance;

// parser (wording is a guess - adjust to your real SMS, see README note)
const p = m.parseEsewaMessage('Rs. 800.00 received from MAHESH RAWAT (9812345678) on 08-Dec. Txn ID: 1U7HMDY. Remarks: SRX12345');
assert.equal(p.amount, 800); assert.equal(p.sender, 'MAHESH RAWAT'); assert.equal(p.txnId, '1U7HMDY'); assert.equal(p.ref, 'SRX12345');
assert.equal(m.nameKey('Rawat  mahesh.'), m.nameKey('MAHESH RAWAT'));

await U('u1'); await U('u2'); await U('u3');
// 1) happy path
let s = await m.createAutoSession({ uid: 'u1', amount: 800, senderName: 'Mahesh Rawat' });
assert.ok(s.ok); assert.equal((await m.sessionStatus('u1', s.reqId)).status, 'PENDING');
let r = await m.handleIncoming({ text: 'Rs. 800.00 received from MAHESH RAWAT. Txn ID: 1AAAAAA' });
assert.equal(r.result, 'credited'); assert.equal(await bal('u1'), 800);
assert.equal((await m.sessionStatus('u1', s.reqId)).status, 'APPROVED');
// 2) same SMS again -> no double credit
r = await m.handleIncoming({ text: 'Rs. 800.00 received from MAHESH RAWAT. Txn ID: 1AAAAAA' });
assert.equal(r.result, 'duplicate'); assert.equal(await bal('u1'), 800);
// 3) wrong amount / wrong name -> nothing
s = await m.createAutoSession({ uid: 'u2', amount: 500, senderName: 'Sita Devi' });
assert.equal((await m.handleIncoming({ text: 'Rs. 400 received from SITA DEVI. 1BBBBBB' })).result, 'unmatched');
assert.equal((await m.handleIncoming({ text: 'Rs. 500 received from RAM THAPA. 1CCCCCC' })).result, 'unmatched');
assert.equal(await bal('u2'), 0);
// 4) user paid first, pressed Pay afterwards
await m.handleIncoming({ text: 'Rs. 500 received from HARI BAHADUR. 1DDDDDD' });
s = await m.createAutoSession({ uid: 'u3', amount: 500, senderName: 'Hari Bahadur' });
assert.equal(await bal('u3'), 500);
// 5) two users, same amount + name -> admin decides, nobody auto-credited
await U('u4'); await U('u5');
await m.createAutoSession({ uid: 'u4', amount: 600, senderName: 'Same Name' });
await m.createAutoSession({ uid: 'u5', amount: 600, senderName: 'Same Name' });
assert.equal((await m.handleIncoming({ text: 'Rs. 600 received from SAME NAME. 1EEEEEE' })).result, 'ambiguous');
assert.equal(await bal('u4'), 0); assert.equal(await bal('u5'), 0);
// 6) cancelled session is not credited
await U('u6'); s = await m.createAutoSession({ uid: 'u6', amount: 700, senderName: 'Gita Rai' });
assert.equal((await m.cancelSession('u6', s.reqId)).status, 'CANCELLED');
assert.equal((await m.handleIncoming({ text: 'Rs. 700 received from GITA RAI. 1FFFFFF' })).result, 'unmatched');
assert.equal(await bal('u6'), 0);
// 7) validation
assert.equal((await m.createAutoSession({ uid: 'u6', amount: 50, senderName: 'Gita Rai' })).ok, false);
assert.equal((await m.createAutoSession({ uid: 'u6', amount: 800, senderName: '' })).ok, false);
console.log('esewa auto tests passed');
