// src by SRT X CHEATS. Copy right SRT X CHEATS
// ONE place for the supplier API address (Keys API + price list + catalogue + key reset all use the same endpoint).
export const PROVIDER_DEFAULT_URL = 'https://adminpanels.to/api/reseller_v1.php';
// RESELLER_ENDPOINT in the env still works for a future move, but the old domain (bantibhaiya.to) is ignored so an old env value cannot keep the store on the dead address.
export function providerUrl() {
  const e = String(process.env.RESELLER_ENDPOINT || '').trim();
  return e && /^https?:\/\//i.test(e) && !/bantibhaiya\.to/i.test(e) ? e : PROVIDER_DEFAULT_URL;
}
