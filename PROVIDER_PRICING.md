# Provider price list, auto prices, Reseller mode (Dec 16 update 2)

## Prices (INR -> NRP, rate 1.6, all editable in Admin > Products > API PRODUCTS)
| Mode | Formula | Example |
|---|---|---|
| USER | `price_user` x rate (no extra %) | 50 x 1.6 = **80.00** |
| RESELLER | `price_reseller` x rate + 5% | 30 x 1.6 = 48 + 5% = **50.40** |
| PRO RESELLER | `price_pro_inr` x rate + 10% tax | 20 x 1.6 = 32 + 10% = **35.20** |

Provider `price_pro_credit x credit_rate` is used only when `price_pro_inr` is missing.

## How it works
- `src/providerPricing.js` calls the provider `price_list` action (same keys/headers as `fetchRealKey`).
- Admin > Products > **API PRODUCTS**: FETCH shows id, name, duration, device type, status, price_user, price_reseller, price_pro_inr and the NRP store prices. **ADD TO STORE** takes name, image (gallery -> imgbb), download link, tags, durations.
  Products added this way carry `providerSync: true` and are the only ones the sync touches.
- **Every 4 hours** (`intervalHours`) the in-process timer re-reads the list and rewrites prices + provider status of every synced product. If the provider cannot be read, nothing changes.
  Hosts that sleep: point a cron at `GET /api/cron/price-sync?secret=$CRON_SECRET`.
- **At purchase** (web checkout and Reseller API): price list -> find the pid -> update ALL durations of that pid -> price for the buyer's mode -> balance check -> buy key.
  If the list is unreachable the last stored prices are used only when the last good read is < 6 h old, otherwise the sale is refused (nobody is charged a stale price).
  Duration missing from the list, or product not `active` / in maintenance -> not sold.
- The old "price from buy reply" update (`autoPrice.js`) no longer touches synced products.

## Reseller mode is back
- Unlock: ONE deposit of Rs 2000+ (user -> reseller). Pro: 8+ keys (`PRO_RESELLER_MIN_KEYS`, was 10) + ONE deposit of Rs 3500+. Pro itself is unchanged.
- Reseller gets: reseller prices, Reseller API, referral, panel link, PRO ID purchase. `/mode`, admin Roles tab and the dashboard card list it again.
- Get the OLD resellers back: `node scripts/restore-resellers.js` (dry run) then `--apply`. See the script header.

## Env
`RESELLER_API_KEY`, `RESELLER_MASTER_KEY`, `RESELLER_ENDPOINT` (already used) · `CRON_SECRET` (optional) · `RESELLER_MIN_DEPOSIT=2000` · `PRO_RESELLER_MIN_DEPOSIT=3500` · `PRO_RESELLER_MIN_KEYS=8`
Firestore: `config/providerPricing` (rates), `config/providerPricingSync` (last sync), `customProducts.providerSync`.
Admin API: `GET /api/admin/provider/products`, `POST /provider/add`, `POST /provider/sync`, `GET|POST /provider/config`.
