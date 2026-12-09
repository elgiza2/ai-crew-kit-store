// POST /api/pay — on-site card checkout via the Kashier Direct API.
//
// The buyer pays INSIDE the store: the frontend collects email + card
// number + expiry + CVV and posts them here; this server endpoint calls
// Kashier's Direct API and returns success / failure / 3DS — the buyer is
// never sent to Kashier's hosted page.
//
// Verified against https://developers.kashier.io (Dec 9, 2026):
//   - Card form:  POST {test-fep|fep}.kashier.io/v3/orders/
//     (/docs/direct-api/card-form)
//   - Auth: a single `Kashier-Hash` header — HMAC-SHA256 hex of
//     `/?payment={mid}.{reference}.{amount}.{currency}`, keyed with the
//     PAYMENT API KEY (not the secret key). No `save` / cardToken /
//     agreement is sent, so the customerReference is NOT appended to the
//     signed string. (/docs/direct-api/hashing)
//   - Body: apiOperation "PAY", paymentMethod {type "CARD", card
//     {number, nameOnCard, expiry {month, year}, securityCode}},
//     order {reference, amount, currency, description},
//     interactionSource "ECOMMERCE", reconciliation {webhookUrl,
//     merchantRedirect, redirect true}, customer {reference, email},
//     merchantId, newPaymentUI true.
//   - Success: response.result "SUCCESS", response.status "CAPTURED",
//     transactionResponseCode "00".
//   - 3DS: response.operation "3dsecure_verify", status
//     "AUTHENTICATION_INITIATED", authentication.redirectUrl (and/or
//     redirectHtml). The frontend shows that URL in an iframe and listens
//     for the `merchantStoreRedirect` postMessage
//     (/docs/direct-api/3d-secure). Most Egyptian card transactions are
//     challenged — treat 3DS as the happy path, not an edge case.
//   - Webhook: the same Event format + x-kashier-signature verification
//     as payment sessions (/docs/webhooks), so reconciliation.webhookUrl
//     points at the existing /api/webhook/kashier handler.
//
// Card data is NEVER logged and NEVER stored: it is forwarded to Kashier
// in this one request and then discarded. Collecting card data on our own
// pages changes the store's PCI DSS scope vs. the hosted checkout —
// Kashier's docs say to review compliance requirements before choosing
// this path (see the report).
//
// No secrets are hardcoded. Credentials come from Vercel env vars:
//   KASHIER_MERCHANT_ID, KASHIER_API_KEY (Payment API key — signs the
//   hash AND verifies webhooks), KASHIER_AMOUNT (default "29.00" — the
//   launch price, charged in USD so the checkout matches the advertised
//   $29 exactly), KASHIER_CURRENCY (default "USD"),
//   KASHIER_ENVIRONMENT ("live_mode" or "test_mode", default "test_mode"),
//   SITE_URL.
//
// The browser redirect / postMessage success is a UI hint only — never
// proof of payment. Only the webhook (api/webhook/kashier.js) may ever
// mark an order paid.

import crypto from 'node:crypto';

const PRODUCT = {
  id: 'ai-lead-machine',
  name: 'AI Lead Machine for Freelancers',
};

function siteUrl() {
  return (process.env.SITE_URL || 'https://ai-crew-kit-store.vercel.app').replace(/\/$/, '');
}

function orderRef() {
  // Numeric-only reference (timestamp + random digits), matching Kashier's
  // own examples ("1697457648576", "TEST-ORD-…"): the Direct API rejected
  // the earlier "alm_…" reference with 404 "invalid credentials", and the
  // reference format is the last unverified hash input — everything else
  // (endpoint, headers, hash algorithm incl. Kashier's published test
  // vector, amount, currency, merchantId) is verified against the docs.
  return `${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
}

function luhnOk(digits) {
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
    dbl = !dbl;
  }
  return digits.length >= 13 && sum % 10 === 0;
}

function kashierHash(merchantId, reference, amount, currency, apiKey) {
  const path = `/?payment=${merchantId}.${reference}.${amount}.${currency}`;
  return crypto.createHmac('sha256', apiKey).update(path).digest('hex');
}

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

  // --- Validate the buyer + card (no card data is ever logged) ---
  const email = (body.email || '').trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Please enter a valid email first.' });
  }
  const card = body.card || {};
  const number = String(card.number || '').replace(/\D/g, '');
  if (!luhnOk(number)) {
    return res.status(400).json({ error: 'Please check the card number — it does not look valid.' });
  }
  const expMonth = String(card.expiryMonth || '').padStart(2, '0');
  const expYear = String(card.expiryYear || '').slice(-2);
  const monthNum = parseInt(expMonth, 10);
  const yearNum = parseInt(expYear, 10);
  const now = new Date();
  const curYY = now.getFullYear() % 100;
  const curMM = now.getMonth() + 1;
  if (!/^\d{2}$/.test(expMonth) || monthNum < 1 || monthNum > 12 ||
      !/^\d{2}$/.test(expYear) ||
      yearNum < curYY || (yearNum === curYY && monthNum < curMM)) {
    return res.status(400).json({ error: 'Please check the card expiry date.' });
  }
  const cvv = String(card.cvv || '').replace(/\D/g, '');
  if (!/^\d{3,4}$/.test(cvv)) {
    return res.status(400).json({ error: 'Please enter the 3-digit security code from the back of your card.' });
  }
  const nameOnCard = (body.name || '').trim();

  // --- Kashier config ---
  // Trimmed: a trailing space/newline copied with the key is the #1
  // cause of "invalid credentials" (the HMAC is computed over the raw
  // value, while HTTP headers are trimmed server-side — so sessions can
  // work while the Direct-API hash fails on the same pasted key).
  const merchantId = (process.env.KASHIER_MERCHANT_ID || '').trim();
  const apiKey = (process.env.KASHIER_API_KEY || '').trim();
  // Amount as a PLAIN number string ("29", not "29.00"): Kashier's own
  // docs sign integer amounts — the published test vector signs
  // "/?payment=mid-0-1.99.20.EGP", the curl example sends amount "1",
  // and the JS example's 22.00 formats as "22" in a template literal.
  // Signing "29.00" while Kashier verifies the hash against "29" is a
  // hash mismatch, which Kashier reports as 404 "invalid credentials".
  // The same normalized value is sent in the body, so hash and body agree.
  const amount = String(Number(process.env.KASHIER_AMOUNT || '29.00'));
  const currency = process.env.KASHIER_CURRENCY || 'USD';
  if (!merchantId || !apiKey) {
    return res.status(200).json({
      configured: false,
      message: 'Checkout is not configured yet — join the waitlist and we will email you the moment sales open.',
      waitlist_url: '/#lead',
    });
  }
  const environment = process.env.KASHIER_ENVIRONMENT || 'test_mode';
  const baseUrl = environment === 'live_mode'
    ? 'https://fep.kashier.io'
    : 'https://test-fep.kashier.io';

  const reference = orderRef();
  const hash = kashierHash(merchantId, reference, amount, currency, apiKey);

  const payload = {
    apiOperation: 'PAY',
    paymentMethod: {
      type: 'CARD',
      card: {
        number,
        ...(nameOnCard ? { nameOnCard } : {}),
        expiry: { month: expMonth, year: expYear },
        securityCode: cvv,
      },
    },
    order: {
      reference,
      amount,
      currency,
      description: `${PRODUCT.name} — one-time digital product`,
    },
    interactionSource: 'ECOMMERCE',
    reconciliation: {
      webhookUrl: `${siteUrl()}/api/webhook/kashier`,
      merchantRedirect: `${siteUrl()}/success.html`,
      redirect: true,
    },
    customer: { reference: email, email },
    merchantId,
    newPaymentUI: true,
  };

  let kashierRes;
  try {
    kashierRes = await fetch(`${baseUrl}/v3/orders/`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'Content-Type': 'application/json',
        'Kashier-Hash': hash,
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.error('Kashier Direct API network error', reference, err.message);
    return res.status(502).json({ error: 'Could not reach the payment provider — please try again shortly.' });
  }

  let data = {};
  try { data = await kashierRes.json(); } catch { /* non-JSON body */ }
  const r = data.response || {};

  // Exact Kashier message when one is present — the frontend shows it as-is.
  const kashierMessage =
    r.messages?.en || r.transactionResponseMessage?.en ||
    data.messages?.en || (typeof data.message === 'string' ? data.message : null);

  // --- 3-D Secure first: it also arrives with a top-level SUCCESS status ---
  const auth = r.authentication || {};
  if (r.operation === '3dsecure_verify' || r.status === 'AUTHENTICATION_INITIATED' ||
      auth.redirectUrl || auth.redirectHtml) {
    return res.status(200).json({
      threeDs: true,
      redirectUrl: auth.redirectUrl || null,
      redirectHtml: auth.redirectHtml || null,
      orderId: r.orderId || r.order?.systemOrderId || null,
      merchantOrderId: r.merchantOrderId || reference,
      orderReference: reference,
      email,
    });
  }

  // --- Paid ---
  if (r.result === 'SUCCESS' &&
      (r.status === 'CAPTURED' || r.status === 'AUTHORIZED' || r.transactionResponseCode === '00')) {
    return res.status(200).json({
      success: true,
      transactionId: r.transactionId || null,
      orderReference: reference,
      merchantOrderId: r.merchantOrderId || reference,
      amount,
      currency,
      maskedCard: r.paymentMethod?.card?.number || null,
      cardBrand: r.paymentMethod?.card?.cardBrand || null,
      email,
    });
  }

  // --- Declined / failed ---
  if (!kashierRes.ok || r.result === 'FAILURE' || r.result === 'ERROR') {
    console.error('Kashier Direct API decline', reference, kashierRes.status, r.transactionResponseCode || '', kashierMessage || '');
    // Auth/config failures (401/403/404) are OUR problem, not the buyer's:
    // never show Kashier's raw "invalid credentials" to a buyer — show a
    // friendly message and let the server log carry the real reason.
    if (kashierRes.status === 401 || kashierRes.status === 403 || kashierRes.status === 404) {
      return res.status(502).json({
        error: 'Checkout is temporarily unavailable — please try again in a few minutes, or email hello@ceyo.si and we will help you order.',
        amount,
        currency,
      });
    }
    return res.status(402).json({
      error: kashierMessage || 'Your card was declined. Please check the card details or try a different card.',
      amount,
      currency,
    });
  }

  // Anything else we do not recognise: fail closed, do not claim success.
  console.error('Kashier Direct API unexpected response', reference, kashierRes.status, JSON.stringify(data).slice(0, 500));
  return res.status(502).json({ error: kashierMessage || 'Payment could not be completed — please try again shortly.' });
}
