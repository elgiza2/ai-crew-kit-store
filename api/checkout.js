// POST /api/checkout — creates a Dodo Payments checkout session for
// AI Lead Machine for Freelancers ($49, launch $29 for the first 100 buyers).
// No secrets are hardcoded. All credentials come from Vercel environment variables.
// If DODO_API_KEY / DODO_PRODUCT_ID are not set, it returns a waitlist response
// instead of failing — the storefront then shows "join the waitlist".
//
// Env vars needed:
//   DODO_API_KEY      — Dodo Payments API key (dodo_test_... or dodo_live_...)
//   DODO_PRODUCT_ID   — Dodo product id for AI Lead Machine (e.g. pdt_...)
//   DODO_ENVIRONMENT  — "test_mode" (default) or "live_mode"
//   SITE_URL          — public site URL, e.g. https://ai-crew-kit-store.vercel.app
//
// Docs: https://docs.dodopayments.com/api-reference/checkout-sessions/create

const PRODUCT = {
  id: 'ai-lead-machine',
  name: 'AI Lead Machine for Freelancers',
  price_cents: 4900,
  launch_price_cents: 2900,
  currency: 'USD',
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  let body = {};
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {}); } catch { /* ignore */ }

  if (body.product && body.product !== PRODUCT.id) {
    return res.status(400).json({ error: 'Unknown product' });
  }

  const apiKey = process.env.DODO_API_KEY;
  const productId = process.env.DODO_PRODUCT_ID;
  const environment = process.env.DODO_ENVIRONMENT || 'test_mode';
  const siteUrl = (process.env.SITE_URL || 'https://ai-lead-machine-store.vercel.app').replace(/\/$/, '');

  // Payments not configured yet — honest fallback, never a fake checkout.
  if (!apiKey || !productId) {
    return res.status(200).json({
      configured: false,
      message: 'Checkout is not configured yet — join the waitlist and we will email you the moment sales open.',
      waitlist_url: '/#lead',
    });
  }

  const baseUrl = environment === 'live_mode'
    ? 'https://live.dodopayments.com'
    : 'https://test.dodopayments.com';

  try {
    const response = await fetch(`${baseUrl}/checkouts`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        product_cart: [{ product_id: productId, quantity: 1 }],
        customer: body.email ? { email: body.email, name: body.name || undefined } : undefined,
        return_url: `${siteUrl}/success.html`,
        cancel_url: `${siteUrl}/#pricing`,
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      console.error('Dodo checkout error', response.status, detail);
      return res.status(502).json({ error: 'Checkout provider error — please try again shortly.' });
    }

    const session = await response.json();
    if (!session.checkout_url) {
      return res.status(502).json({ error: 'Checkout provider returned no URL — please try again shortly.' });
    }
    return res.status(200).json({ configured: true, checkout_url: session.checkout_url, session_id: session.session_id });
  } catch (err) {
    console.error('Dodo checkout exception', err);
    return res.status(502).json({ error: 'Could not reach the checkout provider — please try again shortly.' });
  }
}
