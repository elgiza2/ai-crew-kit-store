# Payments — AI Lead Machine for Freelancers ($49 / launch $29)

How this store takes money, and exactly what Hamza needs to connect before
real sales can start. **No keys are stored anywhere in this repo.** Everything
below is configuration that happens in the Dodo / Kashier dashboards and in
Vercel environment variables.

Product: **AI Lead Machine for Freelancers** — one-time digital product.
Price: **$49 USD** (launch price **$29** for the first 100 buyers).
No shipping, no subscription, 14-day refund.

---

## Option A — Dodo Payments (recommended for international buyers)

Dodo Payments is a merchant of record: it handles tax/VAT and compliance, and
pays out to the seller. Best for selling a $49 digital product worldwide.

Docs: https://docs.dodopayments.com (API reference: `/api-reference/checkout-sessions/create`)

### Setup (dashboard, ~10 minutes)

1. Create an account at https://dodopayments.com and finish merchant onboarding.
2. Create the product in the dashboard: name "AI Lead Machine for Freelancers",
   type one-time, price $49 USD. Note the product id (`pdt_...`).
3. For the launch price, create a discount code or a second $29 product variant
   for the first 100 buyers (simplest: a 100-use discount code worth $20 off).
4. In the dashboard, create an API key. Test keys start with `dodo_test_`,
   live keys with `dodo_live_`. **Test first, switch to live only when ready
   to take real money.**

### Environment variables (Vercel → Project → Settings → Environment Variables)

| Variable | Value | Notes |
|---|---|---|
| `DODO_API_KEY` | `dodo_live_...` (or `dodo_test_...` while testing) | Secret. Server-side only, never in the browser. |
| `DODO_PRODUCT_ID` | `pdt_...` | From the Dodo dashboard product page. |
| `DODO_ENVIRONMENT` | `live_mode` or `test_mode` | Default `test_mode`. |
| `SITE_URL` | `https://ai-lead-machine-store.vercel.app` | Used for `return_url` / `cancel_url`. |

### Checkout flow (already implemented in `api/checkout.js`)

1. Buyer clicks **Buy now** → browser `POST /api/checkout` with `{ product: "ai-lead-machine" }`.
2. The function calls `POST https://live.dodopayments.com/checkouts`
   (or `https://test.dodopayments.com/checkouts` in test mode) with header
   `Authorization: Bearer <DODO_API_KEY>` and body:
   ```json
   {
     "product_cart": [{ "product_id": "<DODO_PRODUCT_ID>", "quantity": 1 }],
     "customer": { "email": "buyer@example.com" },
     "return_url": "https://ai-lead-machine-store.vercel.app/success.html",
     "cancel_url": "https://ai-lead-machine-store.vercel.app/#pricing"
   }
   ```
3. Dodo returns `{ "session_id": "...", "checkout_url": "https://checkout.dodopayments.com/..." }`.
   The buyer is redirected to that hosted checkout page.
4. After payment Dodo redirects the buyer to `return_url` with `payment_id`,
   `status` and `email` appended. **The redirect is a UI hint only — never
   proof of payment.**

### Webhook for delivery (to build next)

1. In the Dodo dashboard, register a webhook endpoint:
   `https://ai-lead-machine-store.vercel.app/api/webhook/dodo`.
2. Dodo sends Standard Webhooks (signed `webhook-id` / `webhook-timestamp` /
   `webhook-signature` headers). Verify the signature with the webhook secret
   before trusting the event.
3. On `payment.succeeded`, insert a row into Supabase `store_orders`
   (email, product `ai-lead-machine`, amount_cents `4900` or `2900`,
   currency `USD`, payment_provider `dodo`, payment_id, status `paid`)
   and email the buyer the download link. Only the webhook grants access —
   never the browser redirect.
4. Refunds: `POST /payments/{payment_id}/refunds` (or from the dashboard)
   within the 14-day guarantee window; mark the order `refunded` in Supabase.

### No-code fallback

If no code is wanted at all, a static payment link works with zero backend:
`https://checkout.dodopayments.com/buy/{product_id}`
(test mode: `https://test.checkout.dodopayments.com/buy/{product_id}`).
The Buy button can point straight at it — but then there is no automatic
order record or delivery email; orders must be fulfilled manually from the
Dodo dashboard.

---

## Option B — Kashier (best for Egyptian buyers paying in EGP / by card)

Kashier is an Egyptian payment gateway (cards, wallets, installments, valU).
Best for buyers in Egypt who want to pay in EGP or with local cards.
Docs: https://developers.kashier.io (full docs at `/llms-full.txt`).

### Setup (dashboard)

1. Create a merchant account at https://kashier.io and finish KYC.
2. From the dashboard, copy three values:
   - Merchant ID (`MID-...`)
   - Payment API key (signs the checkout URL; verifies webhook/redirect signatures)
   - Secret key (server API calls: order lookup, refunds, voids)

### Environment variables

| Variable | Value |
|---|---|
| `KASHIER_MERCHANT_ID` | `MID-...` |
| `KASHIER_API_KEY` | Payment API key |
| `KASHIER_SECRET_KEY` | Secret key (server-only) |

### Checkout flow (hosted payment page, signed URL)

1. Server builds a signed checkout URL to `https://checkout.kashier.io/`:
   ```
   hash = HMAC-SHA256(apiKey, "/?payment=" + merchantId + "." + orderId + "." + amount + "." + currency)
   ```
   The **same amount string** must go into the hash and the URL, or the
   hosted page fails with "invalid hash" when the buyer presses Pay.
   `orderId` is your own reference (unique per attempt, e.g. `alm_1001`).
2. Buyer pays by card on Kashier's hosted page (Arabic by default, brandable).
3. Kashier POSTs the result to your `serverWebhook` URL with the signature in
   the `x-kashier-signature` header (HMAC-SHA256 with the Payment API key).
   Verify it, then mark the order paid in Supabase and send the download link.
4. Buyer is redirected back to `merchantRedirect` (the thank-you page) —
   again, the redirect is UX only; the webhook is the source of truth.
5. Refunds: `PUT /v3/orders/{kashierOrderId}` with action `REFUND`;
   same-day void: action `VOID`. Needs the secret key.

### Price in EGP

Kashier charges in EGP (or USD if the MID supports it). If selling in EGP,
price the product at the EGP equivalent of $49 at launch (e.g. ~2,400 EGP —
set the exact figure in the dashboard when going live) and store
`amount_cents` + `currency: "EGP"` in `store_orders`.

---

## Which to use?

- **Dodo first** — one integration, worldwide buyers, tax handled, and the
  checkout function is already written. Use it for the global launch.
- **Add Kashier second** — for Egyptian buyers who prefer EGP/local cards.
  It is a second checkout path (`/api/checkout?provider=kashier`), not a
  replacement.

## What Hamza still needs to do (nothing else)

1. Create a Dodo Payments account + product, paste `DODO_API_KEY` and
   `DODO_PRODUCT_ID` into Vercel env vars (and flip `DODO_ENVIRONMENT` to
   `live_mode` when ready). **Or** create a Kashier merchant account and paste
   `KASHIER_MERCHANT_ID` / `KASHIER_API_KEY` / `KASHIER_SECRET_KEY`.
2. (Optional, one tap each) Connect Shopify or Gumroad — see
   `shopify-product.json` and `gumroad-draft.md` in the repo root.
3. Do a $1 test purchase in test mode, then switch to live.

Until keys are set, the Buy button honestly shows "checkout not configured
yet — join the waitlist" and no fake checkout is ever shown.
