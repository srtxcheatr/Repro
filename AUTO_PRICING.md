# Auto pricing, provider fetch, profit

Formulas (INR -> NRP, rate default 1.6, all editable in Admin > Products > API Fetch):
- cost = providerR * rate            (9 * 1.6 = 14.40)
- pro reseller = cost * 1.10         (15.84)
- reseller     = cost * 1.50         (21.60)
- user         = reseller * 2        (43.20)
- profit       = price paid - cost   (20 - 10*1.6 = 4)

Refresh: every `intervalMin` (default 60) by the in-process timer, again when anyone buys (web or API, at most once a minute),
and on demand with SYNC NOW. Only durations with `autoPrice: true` are touched.

Env (optional):
- `CRON_SECRET`  enables GET /api/cron/price-sync?secret=...  (point cron-job.org / UptimeRobot at it every 30-60 min:
  Render free tier sleeps and a sleeping service has no timer)
- `RESELLER_LIST_ACTION`  the provider's "list products" action name if it is not one of products/list/stock/get_products/catalog

Firestore: `config/autoPricing`, `config/providerSync`, `config/providerSnapshot`, `sales` (one doc per paid order; order by `at`).
Admin API: GET/POST /api/admin/auto-pricing[/config|/sync], GET /api/admin/provider/products, POST /api/admin/provider/import-text,
POST /api/admin/provider/add, GET /api/admin/profit.
