# eSewa auto payment verification (personal account)

## How it works
1. User picks amount -> enters the eSewa name they will pay from -> sees QR + your eSewa ID + Ref.
2. User pays, taps PAYMENT DONE -> page polls `/api/user/esewa/status/:reqId` every 2.5 s (120 s).
3. Your **receiving phone** forwards each "money received" SMS / eSewa notification to
   `POST https://<backend>/api/esewa/incoming`. The backend matches **amount + sender name**
   (or the `SRX…` Ref if it appears in the remarks) and credits the balance through the same code as the admin "Load" button.
4. Safety: each eSewa transaction can be used once; two users waiting for the same amount+name are NOT auto-credited
   (sent to the Telegram Load/Cancel bot instead); unmatched payments are kept 20 min in case the user taps Pay late.
   If auto-verify is not configured, the site falls back to the old QR + transaction-ID screen.

## Render environment variables
| Name | Value |
|---|---|
| ESEWA_WEBHOOK_SECRET | long random string (also put in the forwarder) |
| ESEWA_ID | the eSewa number users pay to |
| ESEWA_ACCOUNT_NAME | name shown under the number |

## Forwarder (on the phone that receives the money)
Use any Android SMS/notification forwarder that can POST JSON (or your own small app).
- URL: `https://<backend>/api/esewa/incoming`
- Header: `x-webhook-secret: <ESEWA_WEBHOOK_SECRET>`
- Body: `{"text": "<full SMS text>"}`  (optionally also `amount`, `sender`, `txnId`)
- Only forward eSewa messages that say money was **received**.

## IMPORTANT: tune the parser
`parseEsewaMessage()` in `src/esewaAuto.js` guesses eSewa's wording. Send a real received-SMS (hide the phone numbers)
and adjust the regexes if amount / sender name / transaction code are not extracted.
Test: `node tests/esewa.test.mjs`
