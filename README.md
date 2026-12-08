# AI Lead Machine for Freelancers — store

Static storefront (plain HTML/CSS/JS) + Vercel serverless functions.
Live site: https://ai-lead-machine-store.vercel.app (after deploy)

## Product

- **AI Lead Machine for Freelancers** — 12 automations, 60 prompts, Notion CRM
- **$49 one-time** — launch price **$29 for the first 100 buyers**, then $49
- 14-day money-back guarantee, instant download, personal licence

## Structure

```
site/
  index.html        storefront (hero, what's inside, pricing, FAQ, email capture)
  styles.css        dark theme, mobile-first
  app.js            lead form (localStorage + POST /api/lead) + Buy button
  success.html      post-payment thank-you page (redirect only, not proof of payment)
  api/checkout.js   POST /api/checkout → Dodo Payments checkout session (stub-safe: waitlist fallback when keys unset)
  api/lead.js       POST /api/lead → Supabase store_leads (graceful when unset)
  robots.txt / sitemap.xml / vercel.json
  PAYMENTS.md       Dodo + Kashier integration notes (endpoints, env vars, webhooks)
shopify-product.json   one-step Shopify import
gumroad-draft.md       copy-paste Gumroad listing
supabase/migrations/001_store.sql   store_leads + store_orders, RLS on
```

## Deploy

Vercel project root: `site/` (static + serverless functions). No build step.

## Env vars (Vercel)

- `DODO_API_KEY`, `DODO_PRODUCT_ID`, `DODO_ENVIRONMENT` (test_mode/live_mode), `SITE_URL`
- `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` (for /api/lead)
- Kashier (later): `KASHIER_MERCHANT_ID`, `KASHIER_API_KEY`, `KASHIER_SECRET_KEY`

See `site/PAYMENTS.md` for the full integration notes. No secrets in this repo.
