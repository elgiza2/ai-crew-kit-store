// POST /api/lead — accepts email-capture submissions from the storefront.
// Stores the lead in Supabase (store_leads) when configured; otherwise it
// still answers 200 so the form shows success (the browser also keeps a
// localStorage copy). Never blocks the user on a backend that isn't wired yet.
//
// Env vars needed:
//   SUPABASE_URL            — Supabase project URL
//   SUPABASE_SERVICE_KEY    — service-role key (server-side only, never in the browser)

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  let body = {};
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {}); } catch { /* ignore */ }

  const email = (body.email || '').trim().toLowerCase();
  const name = (body.name || '').trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'A valid email is required' });
  }

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (url && key) {
    try {
      const r = await fetch(`${url.replace(/\/$/, '')}/rest/v1/store_leads`, {
        method: 'POST',
        headers: {
          'apikey': key,
          'Authorization': `Bearer ${key}`,
          'Content-Type': 'application/json',
          'Prefer': 'return=minimal',
        },
        body: JSON.stringify({ email, name: name || null, source: body.source || 'storefront' }),
      });
      if (!r.ok) console.error('Supabase lead insert failed', r.status, await r.text().catch(() => ''));
    } catch (err) {
      console.error('Supabase lead insert exception', err);
    }
  } else {
    console.info('Lead received (Supabase not configured, saved client-side only):', email);
  }

  return res.status(200).json({ ok: true });
}
