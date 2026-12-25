// src by SRT X CHEATS. Copy right SRT X CHEATS
// ONE place for the supplier API address (Keys API + price list + catalogue + key reset all use the same endpoint).
export const PROVIDER_DEFAULT_URL = 'https://adminpanels.to/api/reseller_v1.php';
export const PROVIDER_FALLBACK_URL = 'https://bantibhaiya.to/api/reseller_v1.php';   // the supplier's older address: used only when the main one is down

// RESELLER_ENDPOINT in the env still works for a future move, but the old domain written there is ignored so an old env value cannot
// keep the store on it as the MAIN address.
export function providerUrl() {
  const e = String(process.env.RESELLER_ENDPOINT || '').trim();
  return e && /^https?:\/\//i.test(e) && !/bantibhaiya\.to/i.test(e) ? e : PROVIDER_DEFAULT_URL;
}
export function providerUrls() {
  const main = providerUrl();
  const fb = String(process.env.RESELLER_FALLBACK_ENDPOINT ?? PROVIDER_FALLBACK_URL).trim();
  return fb && /^https?:\/\//i.test(fb) && fb !== main ? [main, fb] : [main];
}

// POST to the supplier. When the MAIN address is down the same request goes to the fallback address.
//  - Cloudflare 520-523 / 525-527 ("cannot reach the supplier server"): the request never reached the supplier, so it is safe to retry
//    on the fallback for EVERY action, also for buy / reset_key.
//  - Other server errors and network errors are retried only for read-only actions (price list, catalogue, check_key ...),
//    never for buy / reset_key (the first request may already have been processed).
export async function providerFetch(init, { readOnly = false, timeoutMs = 30000 } = {}) {
  const cfDown = (s) => [520, 521, 522, 523, 525, 526, 527].includes(s);
  let last = null;
  for (const url of providerUrls()) {
    try {
      const res = await fetch(url, { redirect: 'follow', ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (cfDown(res.status) || (readOnly && res.status >= 500)) { last = res; continue; }
      return res;
    } catch (e) {
      if (!readOnly) throw e;
      last = e;
    }
  }
  if (last instanceof Error) throw last;
  return last;
}
