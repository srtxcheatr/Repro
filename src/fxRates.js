// src by SRT X CHEATS. Copy right SRT X CHEATS
// LIVE exchange rates for the "display currency" choice in profile.php (USDT, BD Taka, INR next to NRP and $ credit).
// One request gets the live USDT price in NPR, INR, BDT (CoinGecko). If that fails, the fiat rates of open.er-api.com are used
// (USDT ~ 1 USD). Results are cached for 60 s; if both sources fail the last good rates (up to 24 h old) are kept.
//
// All balances / prices stay stored in NRP. For the site:
//   usdtPerNrp = 1 / (NPR per USDT)      inrPerNrp = INR per USDT / NPR per USDT      bdtPerNrp = BDT per USDT / NPR per USDT
const TTL = 60_000;
const MAX_STALE = 24 * 3600_000;
let memo = null;       // { at, source, usdtNpr, usdtInr, usdtBdt }
let flight = null;

const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };

async function fromCoinGecko() {
  const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=tether&vs_currencies=npr,inr,bdt', { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`coingecko HTTP ${r.status}`);
  const t = (await r.json())?.tether || {};
  const o = { usdtNpr: num(t.npr), usdtInr: num(t.inr), usdtBdt: num(t.bdt) };
  if (!o.usdtNpr || !o.usdtInr || !o.usdtBdt) throw new Error('coingecko: missing rates');
  return { ...o, source: 'coingecko' };
}
async function fromErApi() {
  const r = await fetch('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`er-api HTTP ${r.status}`);
  const j = await r.json();
  const x = j?.rates || {};
  const o = { usdtNpr: num(x.NPR), usdtInr: num(x.INR), usdtBdt: num(x.BDT) };
  if (!o.usdtNpr || !o.usdtInr || !o.usdtBdt) throw new Error('er-api: missing rates');
  return { ...o, source: 'open.er-api.com' };
}

async function refresh() {
  let got = null; const errs = [];
  for (const src of [fromCoinGecko, fromErApi]) {
    try { got = await src(); break; } catch (e) { errs.push(e.message); }
  }
  if (got) { memo = { ...got, at: Date.now() }; return memo; }
  console.error('[fxRates] all sources failed:', errs.join(' | '));
  if (memo && Date.now() - memo.at < MAX_STALE) return memo;   // keep the last good rates
  return null;
}

// Returns { usdtPerNrp, inrPerNrp, bdtPerNrp, nprPerUsdt, updatedAt, source } or null when no rate is known.
export async function getFx() {
  if (!(memo && Date.now() - memo.at < TTL)) {
    if (!flight) flight = refresh().finally(() => { flight = null; });
    await flight;
  }
  if (!memo) return null;
  const { usdtNpr, usdtInr, usdtBdt } = memo;
  const r6 = (n) => Math.round(n * 1e6) / 1e6;
  return { usdtPerNrp: r6(1 / usdtNpr), inrPerNrp: r6(usdtInr / usdtNpr), bdtPerNrp: r6(usdtBdt / usdtNpr), nprPerUsdt: r6(usdtNpr), updatedAt: memo.at, source: memo.source };
}
