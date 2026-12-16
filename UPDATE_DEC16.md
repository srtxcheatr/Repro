# Update (Dec 16)

1. **15-minute IP block** — a failed Pro login blocks that IP on the whole site for 15 min (`src/ipBlock.js`, `includes/ipguard.php`).
   - Backend env (optional): `IP_BLOCK_MINUTES=15`, `IP_BLOCK_AFTER_FAILS=1`, **`SITE_GUARD_KEY=<long random text>`**
   - PHP site `.env`: the **same** `SITE_GUARD_KEY=<same text>` (without it the PHP pages still block through the cookie, but not by real IP)
   - Telegram: `/blocked` lists blocked IPs, `/unblock 1.2.3.4` or `/unblock all`.
2. **$ credit** — admin panel -> Balance tab -> "$ CREDIT RATE" (`1$ = 25 NRP`). Stored balances/prices stay NRP; users see `$ = NRP / rate`.
3. **Telegram `/prolist`** — every pro reseller with login name, contact, balance, spent, keys.
4. **Reseller mode removed** — no unlock, no price tier, `/mode` has user + pro only. Run once: `node scripts/reseller-to-user.js --apply`
   (until then old reseller accounts already behave like users).
5. **User price = pro price x 3** (pro 5 -> user 15) in the store, shop-src, auto pricing and Glory.
