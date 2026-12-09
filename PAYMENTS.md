# Payments — AI Lead Machine for Freelancers ($49 / launch $29)

How this store takes money, and exactly what Hamza needs to connect before
real sales can start. **No keys are stored anywhere in this repo.** Everything
below is configuration that happens in the Dodo / Kashier dashboards and in
Vercel environment variables.

Product: **AI Lead Machine for Freelancers** — one-time digital product.
Price: **$49 USD** (launch price **$29** for the first 100 buyers, via a $20-off
Dodo discount code — see below).
No shipping, no subscription, 14-day refund.

**Status Dec 8, 2026:** the store is live at
https://ai-crew-kit-store.vercel.app, the checkout code for both providers is
written and verified against the vendors' current docs, and the webhook
endpoints exist. **Zero env vars are set in Vercel yet** — the Buy button
honestly shows the waitlist until keys are added. No fake checkout is ever shown.

---

## Bugs fixed Dec 8, 2026 (before going live with payments)

1. **Buy button sent the wrong product id** — `app.js` posted
   `{ product: 'ai-crew-kit' }` (the old name) while `api/checkout.js`
   requires `'ai-lead-machine'`, so every click would have returned
   `400 Unknown product` even after keys were set. Fixed: the button now
   posts `'ai-lead-machine'` and passes its `data-provider`.
2. **Launch price was not wired** — the FAQ promised "$29 automatically"
   but the code never applied any discount. Fixed: `api/checkout.js` now
   passes `discount_codes: [DODO_DISCOUNT_CODE]` to Dodo when that env var
   is set. Create a $20-off code in the Dodo dashboard and set the var.
3. **Kashier had no code at all** — only notes. Fixed: `api/checkout.js`
   now has a real Kashier path using the current **Payment Sessions v3**
   API (see below). The old signed-URL hash formula in earlier notes was
   legacy — do NOT use it.
4. **No webhooks existed** — a paid order would never have been recorded.
   Fixed: `api/webhook/dodo.js` and `api/webhook/kashier.js` now exist
   (fail-closed: unverified events are never stored).

---

## Option A — Dodo Payments (recommended for international buyers)

Dodo Payments is a merchant of record: it handles tax/VAT and compliance, and
pays out to the seller. Best for selling a $49 digital product worldwide.

Docs verified Dec 8, 2026:
https://docs.dodopayments.com/api-reference/checkout-sessions/create

### Setup (dashboard, ~10 minutes)

1. Create an account at https://dodopayments.com and finish merchant onboarding.
2. Create the product in the dashboard: name "AI Lead Machine for Freelancers",
   type one-time, price $49 USD. Note the product id (`pdt_...`).
3. Create a discount code worth $20 off (100 uses) for the launch price.
   The buyer never sees or types it — the server applies it automatically.
4. In the dashboard, create an API key. Test keys start with `dodo_test_`,
   live keys with `dodo_live_`. **Test first, switch to live only when ready
   to take real money.**
5. Dashboard → Developer → Webhooks: add endpoint
   `https://ai-crew-kit-store.vercel.app/api/webhook/dodo`, subscribe to
   `payment.succeeded`, copy the signing secret (`whsec_...`). Test and live
   have separate endpoints/secrets — use the one matching the mode.

### Environment variables (Vercel → Project → Settings → Environment Variables)

| Variable | Required? | Value | Notes |
|---|---|---|---|
| `DODO_API_KEY` | **Yes, for Dodo sales** | `dodo_live_...` (or `dodo_test_...` while testing) | Secret. Server-side only. |
| `DODO_PRODUCT_ID` | **Yes, for Dodo sales** | `pdt_...` | From the Dodo dashboard product page. |
| `DODO_ENVIRONMENT` | Yes, to go live | `live_mode` (default `test_mode`) | Must match the key: test key → test host, live key → live host. |
| `DODO_DISCOUNT_CODE` | For the $29 launch | e.g. `LAUNCH29` | $20-off code, 100 uses. Without it buyers pay $49. |
| `DODO_WEBHOOK_SECRET` | For auto order recording | `whsec_...` | Without it, orders are NOT auto-recorded — fulfil manually from the Dodo dashboard. |
| `SITE_URL` | Recommended | `https://ai-crew-kit-store.vercel.app` | Used for `return_url` / `cancel_url`. The code defaults to this URL if unset. |

### Checkout flow (implemented in `api/checkout.js`)

1. Buyer clicks **Buy now** → browser `POST /api/checkout` with
   `{ product: "ai-lead-machine" }`.
2. The function calls `POST https://live.dodopayments.com/checkouts`
   (or `https://test.dodopayments.com/checkouts` in test mode) with header
   `Authorization: Bearer <DODO_API_KEY>` and body `product_cart`,
   `customer.email`, `return_url`, `cancel_url`, and `discount_codes` when set.
3. Dodo returns `{ session_id, checkout_url }`. The buyer is redirected to
   that hosted checkout page.
4. After payment Dodo redirects the buyer to `return_url` with payment
   details appended. **The redirect is a UI hint only — never proof of
   payment.** Only the webhook (below) marks an order paid.

### Webhook (implemented in `api/webhook/dodo.js`)

- Verifies the Standard Webhooks signature (`webhook-id` /
  `webhook-timestamp` / `webhook-signature`, signed content
  `{id}.{timestamp}.{raw body}`, HMAC-SHA256, base64, 5-minute window).
  **Raw-body warning:** the signature covers the exact bytes Dodo sent —
  the handler reads the raw stream first for this reason.
- Independently confirms via `GET /payments/{payment_id}` (Dodo API) that
  `status === 'succeeded'` and `total_amount` is 4900 or 2900 USD.
  Only `succeeded` counts — `processing` is NOT paid.
- Inserts into Supabase `store_orders` (idempotent on
  `payment_provider` + `payment_id`; a retry returns 409).
- If neither verification can run, the event is acknowledged but NOT stored.

### No-code fallback

Static payment link with zero backend:
`https://checkout.dodopayments.com/buy/{product_id}`
(test mode: `https://test.checkout.dodopayments.com/buy/{product_id}`).
No automatic order record or delivery email — fulfil manually from the
Dodo dashboard.

---

## Option B — Kashier (best for Egyptian buyers paying by card / wallet)

Kashier is an Egyptian payment gateway. Best for buyers in Egypt who want to
pay with local cards or wallets.

Docs verified Dec 8, 2026:
https://developers.kashier.io — **Payment Sessions v3**
(`POST /v3/payment/sessions`, `/docs/accept-payments/payment-sessions`).

### Setup (dashboard)

1. Create a merchant account at https://kashier.io and finish KYC.
2. From the dashboard → Integrations, copy:
   - Merchant ID (`MID-...`)
   - Payment API key (used for creating sessions AND for webhook signatures)
   - Secret key (used as the `Authorization` header for API calls)
   Test and live have different keys — use the matching set.
3. The price is fixed: **$29.00 USD** (launch price for the first 100 buyers, then $49). Kashier charges USD directly — no EGP conversion.

### Environment variables

| Variable | Required? | Value |
|---|---|---|
| `KASHIER_MERCHANT_ID` | **Yes, for Kashier sales** | `MID-...` |
| `KASHIER_API_KEY` | **Yes, for Kashier sales** | Payment API key (also verifies webhooks) |
| `KASHIER_SECRET_KEY` | **Yes, for Kashier sales** | Secret key (the `Authorization` header) |
| `KASHIER_AMOUNT` | Optional — defaults to `29.00` | e.g. `29.00` — amount string, USD | The checkout and the webhook both default to `29.00` USD (the $29 launch price) when this is unset, so Kashier sales work as soon as the three keys above are set. Set the var to change the price. Safe by default: `KASHIER_ENVIRONMENT` defaults to `test_mode`, so no real money moves until `live_mode` is set. |
| `KASHIER_CURRENCY` | Recommended | `USD` (sessions also accept EGP, GBP, EUR) |
| `KASHIER_ENVIRONMENT` | Yes, to go live | `live_mode` (default `test_mode`) |

### Checkout flow (implemented in `api/checkout.js`, provider `kashier`)

1. Buyer clicks **Pay with Kashier** → browser
   `POST /api/checkout?provider=kashier` with `{ product: "ai-lead-machine" }`.
2. The function calls `POST https://test-api.kashier.io/v3/payment/sessions`
   (live: `https://api.kashier.io/v3/payment/sessions`) with headers
   `Authorization: <secret key>` and `api-key: <api key>`, body: `amount`
   (string), `currency`, `order` (unique `alm_...` ref), `merchantId`,
   `merchantRedirect` (thank-you page), `serverWebhook`
   (`https://ai-crew-kit-store.vercel.app/api/webhook/kashier`),
   `display: "en"`, `type: "one-time"`.
3. Kashier returns `{ sessionUrl, sessionId }`. The buyer is redirected to
   `sessionUrl` to pay.
4. Kashier POSTs the result to `serverWebhook`. **The redirect is a UI hint
   only — never proof of payment.** Only the webhook (below) marks an order paid.

### Webhook (implemented in `api/webhook/kashier.js`)

- Verifies `x-kashier-signature`: sort `data.signatureKeys` alphabetically,
  build `key=encodeURIComponent(value)` pairs joined with `&`, HMAC-SHA256
  with the **Payment API Key**, compare hex case-insensitively.
  (Works on the parsed JSON body — no raw body needed.)
- Acts only on fields listed in `signatureKeys`, only on `status: SUCCESS`,
  and only when `amount` + `currency` match `KASHIER_AMOUNT` /
  `KASHIER_CURRENCY`.
- Inserts into Supabase `store_orders` (idempotent on
  `payment_provider` + `transactionId`; a retry returns 409).
- If the webhook carries no customer email, the order is NOT stored —
  fulfil manually from the Kashier dashboard.

---

## Option B2 — Kashier Direct API: on-site checkout (live code Dec 9, 2026, NOT yet deployed/tested)

The hosted Payment Sessions flow above works, but the buyer leaves the
store for Kashier's page. The store now uses the **Direct API** instead:
the buyer pays in the store's own card form; `api/pay.js` charges the
card server-side. Docs verified Dec 9, 2026:
https://developers.kashier.io/docs/direct-api (+ `/card-form`,
`/hashing`, `/3d-secure`, `/webhooks`).

- Endpoint: `POST https://fep.kashier.io/v3/orders/` (live) /
  `https://test-fep.kashier.io/v3/orders/` (test).
- Auth: one `Kashier-Hash` header — HMAC-SHA256 hex of
  `/?payment={mid}.{reference}.{amount}.{currency}`, keyed with the
  **Payment API Key** (not the secret key). No card save/token is sent,
  so no customerReference is appended to the signed string.
- Request: `apiOperation: "PAY"`, `paymentMethod: {type: "CARD", card:
  {number, nameOnCard, expiry {month, year}, securityCode}}`,
  `order: {reference, amount, currency, description}`,
  `interactionSource: "ECOMMERCE"`, `reconciliation: {webhookUrl:
  /api/webhook/kashier, merchantRedirect: /success.html, redirect: true}`,
  `customer: {reference: email, email}`, `merchantId`, `newPaymentUI: true`.
- Success: `response.result === "SUCCESS"` + status `CAPTURED` (or
  `AUTHORIZED`) / `transactionResponseCode "00"` → in-page success state.
- 3-D Secure (most Egyptian cards are challenged): response
  `operation: "3dsecure_verify"`, status `AUTHENTICATION_INITIATED`,
  `authentication.redirectUrl` — shown in an on-page iframe; Kashier
  posts a `merchantStoreRedirect` message when the bank challenge ends
  (`SUCCESS` + `response.card.result === "SUCCESS"` = authenticated).
- Webhook: same Event format + `x-kashier-signature` verification as
  sessions, so the existing `api/webhook/kashier.js` handles it.
- Amount: same `KASHIER_AMOUNT` default `29.00` USD — the launch price, charged in USD so the checkout matches the advertised $29 exactly (fixed Dec 9, 2026 — was 2400.00 EGP / ~$44.47). Vercel env var is set to `29` (integer, no decimals).
- Card data is never logged or stored; it is forwarded to Kashier in one
  request and discarded. Collecting card data on our own pages changes
  the store's PCI DSS scope vs. hosted checkout — review compliance
  before going live (Kashier's own warning on the Direct API page).
- The old hosted flow (`api/checkout.js`, Payment Sessions v3) is still
  in the repo but no longer called by the storefront. The Dodo button
  was removed from the UI (Dodo was never live — no keys yet); `api/checkout.js`'
  Dodo path is ready to use the moment `DODO_API_KEY` + `DODO_PRODUCT_ID`
  are set (see Option A above).

## Shared: order storage (Supabase)

Both webhooks write to `store_orders` — but only if Supabase is configured
**and** the migration has been run:

| Variable | Required? | Value |
|---|---|---|
| `SUPABASE_URL` | For auto order/lead storage | Supabase project URL |
| `SUPABASE_SERVICE_KEY` | For auto order/lead storage | Service-role key (server-only, never in the browser) |

Migration: `supabase/migrations/001_store.sql` — creates `store_leads` and
`store_orders` with RLS. **It has NOT been run against any database yet.**
Run it in a Supabase project for the store (do NOT run it against the live
Ceyo production database). Until it is run and the vars are set, leads are
kept only in the visitor's browser (`localStorage`) and orders must be
fulfilled manually from the Dodo/Kashier dashboards.

## BLOCKED — Kashier Direct API rejects the merchant (Dec 9, 2026, live-tested)

The on-site Direct checkout is deployed, but Kashier's FEP answers every
call with an auth error — **live: HTTP 404 "invalid credentials"**,
**test: HTTP 403 "Forbidden request"** — so no card can be charged yet.
Everything checkable from the outside is verified correct:

- Hash algorithm reproduces Kashier's own published test vector exactly
  (`/?payment=mid-0-1.99.20.EGP` + key `11111` →
  `606a8a1307d64caf4e2e9bb724738f115a8972c27eccb2a8acd9194c357e4bec`).
- Endpoint, method, headers, body shape match the docs + OpenAPI spec.
- Amount tried as `"29.00"` and `"29"`; reference tried as `"alm_…"` and
  numeric-only; credentials are `.trim()`ed in code; currency USD and
  merchantId are proven good — **the hosted sessions flow still creates a
  real live session with the same keys**
  (`POST /api/checkout?provider=kashier` → `payments.kashier.io/session/…?mode=live`).

So the failure is account-side, not code-side. Two possible causes, both
need Hamza in the Kashier dashboard (merchant.kashier.io → Integrations):

1. **The `KASHIER_API_KEY` in Vercel is not the live Payment API Key**
   for this merchant (test/live mix-up, or swapped with the secret key).
   The sessions endpoint authenticates mainly via the secret key, so a
   wrong API key would not break sessions — but it breaks the Direct hash.
   Re-copy the **live** Payment API Key (and Secret Key) carefully, with
   no trailing spaces, into the Vercel **production** env vars, redeploy,
   and re-test `POST /api/pay` with a decline card.
2. **Direct API (FEP) is not enabled for the merchant account.** The
   sessions product works, but the Direct API is a separate surface.
   Confirm it is enabled for the account, or ask Kashier support to
   enable it.

Until one of those lands, the storefront's pay form shows a friendly
"temporarily unavailable" message on auth failures (never Kashier's raw
error). Workaround if selling cannot wait: the hosted sessions flow
(`api/checkout.js`, provider `kashier`) works live at $29 USD — it just
redirects the buyer to Kashier's hosted page, which Hamza asked to avoid.

## Still NOT wired (do not promise it to buyers)

- **Download delivery email.** No email provider is connected yet. After a
  verified payment, the buyer must currently be sent the files manually
  (or from the Dodo/Kashier dashboard). Wiring Resend/SendGrid is the next
  step after the first test payment — it needs its own API key.
- **Free starter-pack email.** The lead form records the lead (Supabase when
  configured, otherwise browser-local only). It does not send anything by
  itself. The form copy no longer promises an inbox delivery.

## Which to use?

- **Dodo first** — one integration, worldwide buyers, tax handled.
  Minimum to take real money: `DODO_API_KEY` + `DODO_PRODUCT_ID` +
  `DODO_ENVIRONMENT=live_mode`.
- **Add Kashier second** — for Egyptian buyers who prefer EGP/local cards.
  Minimum: `KASHIER_MERCHANT_ID` + `KASHIER_API_KEY` +
  `KASHIER_SECRET_KEY` (the amount defaults to `29.00` USD unless
  `KASHIER_AMOUNT` is set). **Legacy note:** the old signed-URL hosted
  checkout (`checkout.kashier.io` + HMAC-SHA256 hash) is NOT used — it is
  not in Kashier's current docs. The implemented path is Payment Sessions
  v3, verified against https://developers.kashier.io on Dec 8, 2026.

## Go-live test procedure (do this before announcing sales)

1. Set the **test** keys, keep `*_ENVIRONMENT=test_mode`.
2. Buy once with a test card. Confirm: checkout opens, payment succeeds,
   webhook returns 200, `store_orders` gets one `paid` row, no duplicate on retry.
3. Switch the keys to **live** and set `*_ENVIRONMENT=live_mode`. Redeploy
   (Vercel redeploys automatically on push; env changes need a redeploy too).
4. Buy once for real ($29 launch / $49), refund it inside 14 days if it was
   only a test, and confirm the order row and the manual delivery email.
