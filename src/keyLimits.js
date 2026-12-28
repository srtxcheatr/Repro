// How many keys an account may make per day (Nepal time).
import { db } from './firebase.js';
export const DAILY_KEYS = { api: 2, pi: 1 };
export async function takeKeySlot(uid, kind) {
  const day = new Date(Date.now() + 345 * 60_000).toISOString().slice(0, 10);
  const ref = db().collection('keyLimits').doc(uid);
  return db().runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data();
    const used = cur?.day === day ? cur : { day, api: 0, pi: 0 };
    if ((used[kind] || 0) >= DAILY_KEYS[kind]) return false;
    tx.set(ref, { ...used, [kind]: (used[kind] || 0) + 1 });
    return true;
  });
}
export const limitText = (kind) => `Daily limit reached: you can make ${DAILY_KEYS[kind]} ${kind === 'pi' ? 'Pi key' : 'API key'}${DAILY_KEYS[kind] > 1 ? 's' : ''} per day. Try again tomorrow.`;
