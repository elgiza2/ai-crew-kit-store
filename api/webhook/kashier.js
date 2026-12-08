// POST /api/webhook/kashier — Kashier webhook (Payment Sessions v3).
// The ONLY thing that may ever mark a Kashier order paid. Never trust the
// browser redirect or the embedded-checkout postMessage — both can be forged.
//
// Verification (Kashier docs, Dec 8, 2026 — /docs/webhooks, step 4):
//  - Take data.signatureKeys, sort alphabetically.
//  - Build `key=encodeURIComponent(value)` pairs joined with `&`
//    (only the VALUES are URL-encoded).
//  - HMAC-SHA256 that string with the PAYMENT API KEY (not the secret key),
//    hex digest, compare case-insensitively with the `x-kashier-signature`
//    header. Works on the parsed JSON body — no raw body needed.
//  - Act ONLY on fields listed in signatureKeys, only on status SUCCESS,
//    and only when amount + currency match the expected Kashier price.
// Idempotency: key on transactionId + status; an already-stored payment
// returns 409 (Kashier counts 200 and 409 as acknowledged and stops retrying).
// Respond 200 fast; do the work after.
//
// Env vars:
//   KASHIER_API_KEY      Payment API key (signature verification — required)
//   KASHIER_AMOUNT       e.g. "2400.00" — expected EGP amount (required)
//   KASHIER_CURRENCY     default "EGP"
//   SUPABASE_URL, SUPABASE_SERVICE_KEY — for writing store_orders (see
//                        supabase/migrations/001_store.sql — must be run first)

import crypto from 'node:crypto';

function verifyKashier(data, receivedSignature, apiKey) {
  const keys = Array.isArray(data.signatureKeys) ? [...data.signatureKeys].sort() : [];
  if (!keys.length || !receivedSignature) return false;
  const payload = keys
    .filter((k) => data[k] !== undefined && data[k] !== null)
    .map((k) => `${k}=${encodeURIComponent(String(data[k]))}`)
    .join('&');
  const digest = crypto.createHmac('sha256', apiKey).update(payload).digest('hex');
  return digest.toLowerCase() === String(receivedSignature).toLowerCase();
}

async function alreadyStored(transactionId) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key || !transactionId) return false;
  const r = await fetch(
    `${url.replace(/\/$/, '')}/rest/v1/store_orders?payment_provider=eq.kashier&payment_id=eq.${encodeURIComponent(transactionId)}&select=id`,
    { headers: { apikey: key, Authorization: `Bearer ${key}` } },
  );
  if (!r.ok) return false;
  const rows = await r.json().catch(() => []);
  return Array.isArray(rows) && rows.length > 0;
}

async function storeOrder(order) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) return { stored: false, note: 'Supabase not configured — fulfil manually from the Kashier dashboard' };
  const r = await fetch(`${url.replace(/\/$/, '')}/rest/v1/store_orders`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify(order),
  });
  if (!r.ok) { console.error('Supabase order insert failed', r.status, await r.text().catch(() => '')); return { stored: false, note: 'order insert failed — check Vercel logs' }; }
  return { stored: true };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  let body = {};
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {}); } catch { return res.status(400).json({ error: 'Invalid JSON' }); }
  const data = body.data || {};
  const apiKey = process.env.KASHIER_API_KEY;
  if (!apiKey) return res.status(200).json({ ok: true, verified: false, note: 'Kashier API key not configured — fulfil manually from the Kashier dashboard' });

  const received = req.headers['x-kashier-signature'];
  if (!verifyKashier(data, received, apiKey)) {
    console.error('Kashier webhook signature failed');
    return res.status(401).json({ error: 'Invalid webhook signature' });
  }

  // Only SUCCESS, only signed fields, only the expected amount/currency.
  const signedKeys = new Set(Array.isArray(data.signatureKeys) ? data.signatureKeys : []);
  for (const field of ['status', 'amount', 'currency']) {
    if (!signedKeys.has(field)) return res.status(200).json({ ok: true, verified: true, stored: false, note: `Unsigned field ${field} — not acting on it` });
  }
  if (data.status !== 'SUCCESS') return res.status(200).json({ ok: true, verified: true, ignored: true, status: data.status });

  // Same default as api/checkout.js — the amount the checkout charges when
  // KASHIER_AMOUNT is unset. Keep the two in sync or a real payment will
  // fail this check and never be stored.
  const expectedAmount = Number(process.env.KASHIER_AMOUNT || '2400.00');
  const expectedCurrency = process.env.KASHIER_CURRENCY || 'EGP';
  if (Number(data.amount) !== expectedAmount || data.currency !== expectedCurrency) {
    console.warn('Kashier webhook amount/currency mismatch', data.amount, data.currency, 'expected', expectedAmount, expectedCurrency);
    return res.status(200).json({ ok: true, verified: true, stored: false, note: 'Amount/currency mismatch — not stored' });
  }

  const transactionId = data.transactionId || data.kashierOrderId;
  if (transactionId && (await alreadyStored(transactionId))) return res.status(409).json({ ok: true, duplicate: true });

  const email = data.customer?.email || data.email || null;
  if (!email) return res.status(200).json({ ok: true, verified: true, stored: false, note: 'No customer email in webhook — fulfil manually from the Kashier dashboard' });

  const result = await storeOrder({
    email, product: 'ai-lead-machine',
    amount_cents: Math.round(Number(data.amount) * 100), currency: data.currency,
    payment_provider: 'kashier', payment_id: transactionId || null, status: 'paid',
  });
  // TODO: email the buyer the download link here once an email provider is
  // wired (Resend/SendGrid). Until then, fulfil from the Kashier dashboard.
  return res.status(200).json({ ok: true, verified: true, ...result });
}
