# Provider price_list sync (every 4 hours)

`src/priceSync.js` calls the provider with `action=price_list` and writes every product into `customProducts` by itself.

| Store field | Provider field |
|---|---|
| pid | product_id |
| row / name | name (+ duration) |
| duration / apiDuration | durations[].duration |
| tags | device_type (Root + Nonroot -> ROOT and NONROOT) |
| status | status / maintenance -> maintenance or out of stock |
| price (user) | durations[].price_user (INR) x 1.6 |
| priceProReseller | durations[].price_pro_inr x 1.6, +10% |
| image | image |
| videoFile | video_file |
| downloadLink | links.link / link |

Examples: user 50 INR -> **80.00 NRP**. Pro 20 INR -> 32 + 10% = **35.20 NRP**. The provider's reseller price is never read.

- New durations are created (sku `api_<pid>_<duration>`), existing ones are updated. A manual product with the same pid + duration is adopted: it gets the new prices, but keeps its own image / link / tags.
- A duration that disappears from the list is set to out of stock until it returns. An empty or failed reply changes nothing.
- Maintenance set by the admin is never overwritten (only status docs marked `apiManaged` are touched).
- Prices of synced products are `apiPriced: true`: the user price is stored as-is (not pro x 3) and the post-purchase hook no longer rewrites it.
- Runs 15 s after boot if due, then checks every 5 min; failed run retries after 15 min.

Env: `RESELLER_API_KEY`, `RESELLER_MASTER_KEY` (required), `RESELLER_ENDPOINT`, `INR_TO_NPR` (1.6), `PRO_TAX_PCT` (10), `PRICE_SYNC_MINUTES` (240), `CRON_SECRET` (optional).
Admin: `GET /api/admin/price-sync`, `POST /api/admin/price-sync/run`. Cron: `GET /api/cron/price-sync?secret=...[&force=1]`.

## Wiring (done)
- `server.js` starts `startPriceSyncScheduler()` and exposes the optional cron URL.
- `routes/srt_x_owner.js`: `GET /price-sync`, `GET /price-sync/products`, `POST /price-sync/run` (admin panel > API Fetch tab).
- `tierPrice()` returns the stored user price for `apiPriced` products (no pro x 3), and `autoPrice.syncFromProvider` no longer overwrites them after a purchase.
- `store.php`: product cards show the provider video (muted, autoplay when visible, pause button) and the image as a slider with arrows.
