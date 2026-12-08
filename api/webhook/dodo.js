// POST /api/webhook/dodo — Dodo Payments webhook (Standard Webhooks / Svix).
// The ONLY thing that may ever mark an order paid. Never trust the browser
// redirect — success.html is a UI hint, not proof of payment.
//
// Verification (two independent checks, either one passing is enough):
//  1. Svix signature — headers webhook-id / webhook-timestamp / webhook-signature.
//     Signed content is `{id}.{timestamp}.{raw body}`, HMAC-SHA256 with the
//     base64-decoded part of the whsec_... secret, base64 output. Compare
//     against every `v1,` entry; timestamp must be within 5 minutes.
//     CAREFUL: the signature covers the EXACT raw bytes. If the body was
//     already parsed to JSON, re-serialising it breaks verification — so this
//     handler reads the raw stream first and only falls back to the parsed
//     body when the stream is empty.
//  2. API confirmation — GET /payments/{payment_id} with DODO_API_KEY and
//     require status === 'succeeded' (only 'succeeded' counts; 'processing'
//     or any requires_* state is NOT paid) and total_amount 4900 or 2900 USD.
//     This does not depend on raw bytes at all.
// If NEITHER check can run (no webhook secret and no API key), the event is
// acknowledged but NOT stored — fulfil manually from the Dodo dashboard.
//
// Env vars:
//   DODO_WEBHOOK_SECRET  whsec_... from Dashboard → Developer → Webhooks (test and
//                        live have separate endpoints/secrets — use the matching one)
//   DODO_API_KEY         for the API-confirmation check
//   DODO_ENVIRONMENT     "test_mode" (default) or "live_mode"
//   SUPABASE_URL, SUPABASE_SERVICE_KEY — for writing store_orders (see
//                        supabase/migrations/001_store.sql — must be run first)
//
// Idempotency: store_orders has a unique index on (payment_provider,
// payment_id), and this handler checks for an existing row first — a retry
// returns 409 and creates no second order.

import crypto from 'node:crypto';

const EXPECTED_AMOUNTS = new Set([4900, 2900]);

async function readRawBody(req) {
  if (typeof req.body === 'string') return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  // Try the raw stream (works when nothing parsed the body yet).
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    if (chunks.length) return Buffer.concat(chunks).toString('utf8');
  } catch { /* stream already consumed — fall through */ }
  if (req.body && typeof req.body === 'object') return JSON.stringify(req.body);
  return '';
}

function verifySvix(rawBody, headers, secret) {
  const keyPart = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
  const key = Buffer.from(keyPart, 'base64');
  const id = headers['webhook-id'] || headers['svix-id'];
  const timestamp = headers['webhook-timestamp'] || headers['svix-timestamp'];
  const signature = headers['webhook-signature'] || headers['svix-signature'];
  if (!id || !timestamp || !signature) return { ok: false, reason: 'missing svix headers' };
  const ageSec = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (!Number.isFinite(ageSec) || ageSec > 300) return { ok: false, reason: 'timestamp outside 5-minute window' };
  const signed = `${id}.${timestamp}.${rawBody}`;
  const expected = crypto.createHmac('sha256', key).update(signed).digest('base64');
  const candidates = signature.split(' ').map((s) => s.startsWith('v1,') ? s.slice(3) : null).filter(Boolean);
  for (const candidate of candidates) {
    try {
      if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(candidate))) return { ok: true };
    } catch { /* length mismatch — try next */ }
  }
  return { ok: false, reason: 'signature mismatch' };
}

async function confirmViaApi(paymentId) {
  const apiKey = process.env.DODO_API_KEY;
  if (!apiKey || !paymentId) return null;
  const baseUrl = (process.env.DODO_ENVIRONMENT || 'test_mode') === 'live_mode'
    ? 'https://live.dodopayments.com'
    : 'https://test.dodopayments.com';
  const r = await fetch(`${baseUrl}/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!r.ok) { console.error('Dodo payment lookup failed', r.status); return null; }
  return r.json();
}

async function alreadyStored(paymentId) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) return false;
  const r = await fetch(
    `${url.replace(/\/$/, '')}/rest/v1/store_orders?payment_provider=eq.dodo&payment_id=eq.${encodeURIComponent(paymentId)}&select=id`,
    { headers: { apikey: key, Authorization: `Bearer ${key}` } },
  );
  if (!r.ok) return false;
  const rows = await r.json().catch(() => []);
  return Array.isArray(rows) && rows.length > 0;
}

async function storeOrder(order) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) return { stored: false, note: 'Supabase not configured — fulfil manually from the Dodo dashboard' };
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

  const rawBody = await readRawBody(req);
  let event;
  try { event = JSON.parse(rawBody); } catch { return res.status(400).json({ error: 'Invalid JSON' }); }
  if (event.type !== 'payment.succeeded') return res.status(200).json({ ok: true, ignored: true, type: event.type });

  const data = event.data || {};
  const paymentId = data.payment_id || data.payment?.payment_id || data.id;
  if (!paymentId) return res.status(400).json({ error: 'No payment_id in event' });

  // Check 1: Svix signature (needs the secret + headers + raw body).
  let signatureOk = false;
  const secret = process.env.DODO_WEBHOOK_SECRET;
  if (secret) {
    const check = verifySvix(rawBody, req.headers, secret);
    if (!check.ok) { console.error('Dodo webhook signature failed:', check.reason); return res.status(401).json({ error: 'Invalid webhook signature' }); }
    signatureOk = true;
  }

  // Check 2: confirm with the Dodo API — authoritative, no raw body needed.
  let apiPayment = null;
  try { apiPayment = await confirmViaApi(paymentId); } catch (err) { console.error('Dodo API confirm exception', err); }
  const apiOk = !!apiPayment && apiPayment.status === 'succeeded'
    && EXPECTED_AMOUNTS.has(apiPayment.total_amount) && apiPayment.currency === 'USD';

  if (!signatureOk && !apiOk) {
    // Neither verification path could run — acknowledge, store nothing.
    console.warn('Dodo webhook unverified (no secret, no API confirmation) for', paymentId);
    return res.status(200).json({ ok: true, verified: false, note: 'No verification available — fulfil manually from the Dodo dashboard' });
  }
  if (apiPayment && !apiOk) {
    console.warn('Dodo webhook: API says payment is not succeeded/expected amount', paymentId, apiPayment.status, apiPayment.total_amount);
    return res.status(200).json({ ok: true, verified: false, note: 'Payment not succeeded or unexpected amount — not stored' });
  }

  if (await alreadyStored(paymentId)) return res.status(409).json({ ok: true, duplicate: true });

  const email = apiPayment?.customer?.email || data.customer?.email || data.email || null;
  if (!email) return res.status(200).json({ ok: true, verified: true, stored: false, note: 'No customer email — fulfil manually from the Dodo dashboard' });

  const amountCents = apiPayment?.total_amount || data.total_amount || 4900;
  const result = await storeOrder({
    email, product: 'ai-lead-machine', amount_cents: amountCents, currency: 'USD',
    payment_provider: 'dodo', payment_id: paymentId, status: 'paid',
  });
  // TODO: email the buyer the download link here once an email provider is
  // wired (Resend/SendGrid). Until then, fulfil from the Dodo dashboard.
  return res.status(200).json({ ok: true, verified: true, ...result });
}
