# Sub Reseller / Pro Login update

## Pricing (src/pricing.js, src/srt_storage_product.js -> tierPrice)
- PRO price = `priceProReseller` (unchanged).
- RESELLER price is now derived from the pro price: pro <= 100 -> x2, <= 200 -> x1.8, above 200 -> x1.6
  (5.5 -> 11, 150 -> 270, 300 -> 480). A reseller never pays more than the plain user price.
  Products without a pro price keep their old `priceReseller`.
- SUB RESELLER price = pro price + the % chosen by the pro (0/10/20/30/40/50). 5.5 + 10% = 6.05.
  On purchase (routes/purchase.js, one Firestore transaction): 5.5 stays with the dashboard, 0.55 is credited to the pro
  (balance + `subEarnings` + adminLog line). Owner revenue stats log only the pro price.

## New accounts with user name + password
- `proLogins/{username}` holds the scrypt hash; the account itself is a normal `users/{uid}` doc (`managed: true`).
- POST /api/pro-login/login -> Firebase custom token. Any failure returns 401 and the store shows the fake 403 page + sound.
- POST /api/pro-id/buy (user/reseller, 800 diamonds, refunded if creation fails), GET /mine, POST /reset-password.
- /api/sub-reseller/* (PRO only): me, create (800), percent, percent-all, transfer (min 100), reset-password, disable.
- Admin: GET/POST /api/admin/pro-accounts, /create, /reset-password, /disable (new "Pro IDs" tab in the admin panel).

## Removed
- Refer & Earn: routes/referral.js, src/referral.js, refer.php, the refer-code field on sign-up, 5% cashback hooks.
- "Unlock PRO" card on the dashboard and the "how to unlock PRO" crown. Backend auto-unlock by deposit still works;
  set env `PRO_AUTO_UNLOCK=0` to switch it off.

## Not covered by sub-reseller pricing
Glory bot, shop-project downloads and the PI key API charge a sub reseller the plain USER price (safe default, no margin split).
