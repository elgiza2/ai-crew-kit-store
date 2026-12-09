// POST /api/checkout — creates a real checkout session for
// AI Lead Machine for Freelancers ($49, launch $29 for the first 100 buyers).
//
// Providers (chosen by ?provider= or body.provider, default "dodo"):
//   dodo    — Dodo Payments, POST {live|test}.dodopayments.com/checkouts
//             Verified against https://docs.dodopayments.com/api-reference/checkout-sessions/create
//             (Dec 8, 2026): product_cart [{product_id, quantity:1}], optional
//             discount_codes [], return_url, cancel_url, customer {email}.
//             Returns {session_id, checkout_url}. Launch price = a Dodo
//             discount code worth $20 off, passed via DODO_DISCOUNT_CODE.
//   kashier — Kashier Payment Sessions v3 (current API, Dec 8, 2026):
//             POST {test-api|api}.kashier.io/v3/payment/sessions with headers
//             Authorization: <secret key> and api-key: <api key>.
//             Body: amount (string, e.g. "29.00"), currency, order (unique),
//             merchantId, merchantRedirect, display "en", type "one-time".
//             Returns {sessionUrl, sessionId}.
//             NOTE: the old signed-URL hash formula (checkout.kashier.io with
//             HMAC-SHA256) is legacy — do NOT use it; v3 sessions replace it.
//
// No secrets are hardcoded. All credentials come from Vercel environment
// variables. If the chosen provider is not configured, the endpoint returns
// configured:false and the storefront shows the waitlist — never a fake
// checkout and never a fake "paid" state. Only a provider webhook may ever
// mark an order paid (see api/webhook/dodo.js and api/webhook/kashier.js).
//
// Env vars (Vercel → Project → Settings → Environment Variables):
//   DODO_API_KEY         dodo_test_... / dodo_live_... (required for Dodo)
//   DODO_PRODUCT_ID      pdt_... (required for Dodo)
//   DODO_DISCOUNT_CODE   e.g. LAUNCH29 — $20-off code for the $29 launch price (optional)
//   DODO_ENVIRONMENT     "test_mode" (default) or "live_mode"
//   KASHIER_MERCHANT_ID  MID-... (required for Kashier)
//   KASHIER_API_KEY      Payment API key (required for Kashier)
//   KASHIER_SECRET_KEY   Secret key (required for Kashier)
//   KASHIER_AMOUNT       e.g. "29.00" — USD amount charged via Kashier.
//                        Defaults to "29.00" (the launch price) when unset,
//                        so checkout works as soon as the three keys are set;
//                        set the env var to change the price. The webhook
//                        (api/webhook/kashier.js) uses the same default.
//   KASHIER_CURRENCY     default "USD" (Kashier sessions accept EGP, USD, GBP, EUR)
//   KASHIER_ENVIRONMENT  "test_mode" (default) or "live_mode"
//   SITE_URL             e.g. https://ai-crew-kit-store.vercel.app (default is that URL)

const PRODUCT = {
  id: 'ai-lead-machine',
  name: 'AI Lead Machine for Freelancers',
  price_cents: 4900,
  launch_price_cents: 2900,
  currency: 'USD',
};

function siteUrl() {
  return (process.env.SITE_URL || 'https://ai-crew-kit-store.vercel.app').replace(/\/$/, '');
}

function orderRef(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

async function dodoCheckout(body) {
  const apiKey = process.env.DODO_API_KEY;
  const productId = process.env.DODO_PRODUCT_ID;
  if (!apiKey || !productId) return { configured: false, provider: 'dodo' };
  const environment = process.env.DODO_ENVIRONMENT || 'test_mode';
  const baseUrl = environment === 'live_mode'
    ? 'https://live.dodopayments.com'
    : 'https://test.dodopayments.com';

  const payload = {
    product_cart: [{ product_id: productId, quantity: 1 }],
    customer: body.email ? { email: body.email, name: body.name || undefined } : undefined,
    return_url: `${siteUrl()}/success.html`,
    cancel_url: `${siteUrl()}/#pricing`,
    metadata: { product: PRODUCT.id, order_ref: orderRef('alm') },
  };
  // Launch price: a $20-off discount code makes the $49 product $29 at checkout.
  if (process.env.DODO_DISCOUNT_CODE) payload.discount_codes = [process.env.DODO_DISCOUNT_CODE];

  const response = await fetch(`${baseUrl}/checkouts`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    console.error('Dodo checkout error', response.status, await response.text().catch(() => ''));
    return { error: 'Checkout provider error — please try again shortly.' };
  }
  const session = await response.json();
  if (!session.checkout_url) return { error: 'Checkout provider returned no URL — please try again shortly.' };
  return { configured: true, provider: 'dodo', checkout_url: session.checkout_url, session_id: session.session_id };
}

async function kashierCheckout(body) {
  // Trimmed: a trailing space/newline copied with a key is the #1 cause
  // of "invalid credentials" errors (see api/pay.js).
  const merchantId = (process.env.KASHIER_MERCHANT_ID || '').trim();
  const apiKey = (process.env.KASHIER_API_KEY || '').trim();
  const secretKey = (process.env.KASHIER_SECRET_KEY || '').trim();
  // Default $29.00 USD launch price when KASHIER_AMOUNT is unset —
// checkout works as soon as the three keys are set. Overridable with
// the env var. Safe by default: KASHIER_ENVIRONMENT defaults to
// test_mode, so no real money moves until live_mode is explicitly set.
  const amount = process.env.KASHIER_AMOUNT || '29.00';
  if (!merchantId || !apiKey || !secretKey) return { configured: false, provider: 'kashier' };
  const environment = process.env.KASHIER_ENVIRONMENT || 'test_mode';
  const baseUrl = environment === 'live_mode'
    ? 'https://api.kashier.io'
    : 'https://test-api.kashier.io';
  const order = orderRef('alm');
  const expireAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  const response = await fetch(`${baseUrl}/v3/payment/sessions`, {
    method: 'POST',
    headers: { Authorization: secretKey, 'api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: String(amount),
      currency: process.env.KASHIER_CURRENCY || 'USD',
      order,
      merchantId,
      merchantRedirect: `${siteUrl()}/success.html`,
      serverWebhook: `${siteUrl()}/api/webhook/kashier`,
      display: 'en',
      type: 'one-time',
      paymentType: 'credit',
      allowedMethods: 'card,wallet',
      description: `${PRODUCT.name} — one-time digital product`,
      expireAt,
      maxFailureAttempts: 3,
      customer: { email: body.email, reference: body.email }, // Kashier v3
      // requires BOTH customer.email and customer.reference (400
      // '"customer.reference" is required' without it — seen live Dec 9).
      // The buyer email is the stable customer identifier (no accounts).
      metaData: { product: PRODUCT.id },
    }),
  });
  if (!response.ok) {
    console.error('Kashier checkout error', response.status, await response.text().catch(() => ''));
    return { error: 'Checkout provider error — please try again shortly.' };
  }
  const session = await response.json();
  const sessionUrl = session.sessionUrl || session.data?.sessionUrl;
  const sessionId = session.sessionId || session.data?.sessionId;
  if (!sessionUrl) return { error: 'Checkout provider returned no URL — please try again shortly.' };
  return { configured: true, provider: 'kashier', checkout_url: sessionUrl, session_id: sessionId, order };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  let body = {};
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {}); } catch { /* ignore */ }
  const provider = (req.query?.provider || body.provider || 'kashier').toString().toLowerCase();

  if (body.product && body.product !== PRODUCT.id) {
    return res.status(400).json({ error: 'Unknown product' });
  }

  // A real customer email is REQUIRED: Kashier v3 rejects the session with
  // 400 '"customer" is required' when it is missing, and Dodo uses it for
  // the receipt. Fail fast with a clear message instead of a misleading
  // "not configured" error from the provider call.
  const email = (body.email || '').trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Please enter your email first — the checkout provider needs it to open your payment page.' });
  }
  body.email = email;

  try {
    let result;
    if (provider === 'kashier') result = await kashierCheckout(body);
    else if (provider === 'dodo') result = await dodoCheckout(body);
    else return res.status(400).json({ error: 'Unknown provider' });

    if (result.error) return res.status(502).json({ error: result.error });
    if (!result.configured) {
      return res.status(200).json({
        configured: false,
        provider: result.provider,
        message: 'Checkout is not configured yet — join the waitlist and we will email you the moment sales open.',
        waitlist_url: '/#lead',
      });
    }
    return res.status(200).json(result);
  } catch (err) {
    console.error('Checkout exception', err);
    return res.status(502).json({ error: 'Could not reach the checkout provider — please try again shortly.' });
  }
}
