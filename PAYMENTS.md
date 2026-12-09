# Payments — AI Lead Machine for Freelancers

Last updated: 10 December 2026. This file describes the true current state of payments for this store. No keys are stored anywhere in this repo.

## Product

- **Product:** AI Lead Machine for Freelancers — a one-time digital product (12 automations, 60 prompts, Notion CRM).
- **Price:** $49, with a $29 launch price for the first 100 buyers.
- No shipping, no subscription, 14-day money-back guarantee.
- **Store:** https://store.ceyo.si

## Production checkout: Kashier Direct API

- **Endpoint:** `POST /api/pay` (Kashier Direct API, in `api/pay.js`).
- **Amount:** 1,565 EGP (about $29).
- **Merchant:** Megsy, merchant ID MID-46307-8.
- **Currency:** EGP — the merchant's currency. USD orders fail with 404 "invalid credentials". This is a currency restriction, NOT a missing FEP enablement.
- After payment, Kashier redirects the buyer to `${SITE_URL}/success` (the clean URL; `/success.html` redirects there anyway).

## Hosted checkout: POST /api/checkout

- **Endpoint:** `POST /api/checkout` (in `api/checkout.js`).
- It also charges 1,565 EGP, via the same shared Kashier environment variables listed below.
- **Default provider is now `kashier`.** The provider can still be overridden per request, but Dodo Payments is not available (see below), so do not rely on it.

## Kashier merchant status: NOT activated for live processing

- **Acceptance, 9 November – 9 December 2026: 0 successful / 15 failed / 0% acceptance.**
- The Kashier Business Profile shows: "Kashier Needs To Learn More About Your Business Before You Can Process Payments".
- The Settings → Documents page logs the session out on every browser/account (a Kashier portal bug), so approval / PCI status is unknowable from the dashboard.
- **Only Kashier support (phone 15883) can activate the merchant.** Do not assume live payments work until Kashier confirms activation and a real payment succeeds.

## Dodo Payments: do not use

- Dodo Payments does **not** accept new merchants from Egypt (restricted March 2026; eligibility is by ID-issuing country).
- Do not use Dodo Payments for this store, and do not seek Dodo keys.

## Vercel — Production environment variables

Set these in Vercel, Production environment only:

- `KASHIER_MERCHANT_ID`
- `KASHIER_API_KEY` — live Payment API key, "Default-Live-Key"
- `KASHIER_SECRET_KEY`
- `KASHIER_AMOUNT=1565`
- `KASHIER_CURRENCY=EGP`
- `KASHIER_ENVIRONMENT=live_mode`
- `SITE_URL=https://store.ceyo.si`

**Preview is still USD/29 with an invalid secret key (uncorrected).** Do not copy the Preview values into Production, and do not treat a Preview test as proof that Production works.

## Supabase: connected

- **Project:** "Apps" (org "Apps ads", region eu-west-3), URL https://lxgeetlobyhhytzndpct.supabase.co - never the "Ceyo Email" project (live Ceyo production).
- **Tables:** `public.store_leads` and `public.store_orders` exist (migration `001_store.sql`).
- `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` are both set in Vercel (Production + Preview, key type Secret).
- **Production redeploy:** `dpl_67LEY6rSygfg19WWJE7Cmp5BcZ2o` is READY.
- **Lead capture verified live:** a test lead posted to `/api/lead` landed as a row in `store_leads` (test row removed afterwards).
- Paid-order webhooks insert into `store_orders` with the same credentials, so orders will record once Kashier activates the merchant.

## What to update, and when

- When Kashier activates the merchant, record the date and the result of a real test payment here.
- When Supabase is connected, record the project and the date here, and re-test `/api/lead` and the payment webhooks.
- If any amount, currency or provider changes, update this file, `api/pay.js` and `api/checkout.js` together.
