// AI Lead Machine — storefront logic
//
// Email capture: saves locally, then tries POST /api/lead (graceful fallback).
// Delivery: the free starter pack is an instant download — after a successful
// signup the page shows a direct link to /starter-pack.pdf (no email service
// is wired yet, so the page never promises "in your inbox").
// Buy: hosted Kashier checkout (TEMPORARY). The on-site Kashier Direct API
// form is broken right now — Kashier returns 404 "invalid
// credentials" because the Direct API (FEP) capability is not enabled on the
// merchant account yet. Until Kashier enables it, every [data-buy] button
// collects the buyer email (prefilled from the saved starter-pack email) and
// POSTs to /api/checkout (provider "kashier"), which returns a Kashier
// session URL; the browser redirects there. The on-site card form markup in
// index.html is left in place, unused — it is never opened by this file.

(function () {

  var leadForm = document.getElementById('lead-form');
  var leadMsg = document.getElementById('lead-msg');

  function showLead(msg, ok) {
    leadMsg.hidden = false;
    leadMsg.textContent = msg;
    leadMsg.style.color = ok === false ? '#f87171' : '#22c55e';
  }

  if (leadForm) {
    leadForm.addEventListener('submit', async function (e) {
      e.preventDefault();

      var name = leadForm.name.value.trim();
      var email = leadForm.email.value.trim();

      if (!name || !email) { showLead('Please fill in your name and email.', false); return; }

      // Save locally first — works even before the backend exists.
      try {
        var leads = JSON.parse(localStorage.getItem('ai-lead-machine-leads') || '[]');
        leads.push({ name: name, email: email, source: 'storefront', created_at: new Date().toISOString() });
        localStorage.setItem('ai-lead-machine-leads', JSON.stringify(leads));
      } catch (err) { /* localStorage unavailable — continue to server attempt */ }

      try {
        var res = await fetch('/api/lead', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: name, email: email, source: 'storefront' })
        });

        if (!res.ok) throw new Error('server rejected lead');
      } catch (err) {
        // Backend not deployed yet — the local save above keeps the lead.
        console.info('Lead saved locally; /api/lead not reachable yet.', err);
      }

      leadForm.reset();

      leadMsg.hidden = false;
      leadMsg.style.color = '#22c55e';
      leadMsg.innerHTML = 'You\'re in! Your starter pack is ready — <a href="/starter-pack.pdf" download style="color:#22c55e;text-decoration:underline">download it now (PDF)</a>.';

    });

  }

  // ---------- hosted checkout (temporary — see header) ----------

  // POST /api/checkout contract (provider "kashier"):
  //   request:  { product: 'ai-lead-machine', provider: 'kashier', email }
  //   success:  200 { configured: true, provider: 'kashier',
  //                   checkout_url, session_id, order }
  //   failure:  400/502 { error } — or 200 { configured: false, message,
  //               waitlist_url } when the provider is not configured.
  // The redirect URL field is `checkout_url` (NOT sessionUrl — the API
  // renames Kashier's sessionUrl to checkout_url).

  // Email the visitor already gave us via the free starter-pack form
  // (saved in localStorage by the lead form). Kashier needs a real
  // customer email, so prefill it instead of asking again.
  function savedLeadEmail() {
    try {
      var leads = JSON.parse(localStorage.getItem('ai-lead-machine-leads') || '[]');
      for (var i = leads.length - 1; i >= 0; i--) {
        var em = ((leads[i] && leads[i].email) || '').trim();
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return { email: em, name: leads[i].name || '' };
      }
    } catch (err) { /* ignore — fall through to asking */ }
    return null;
  }

  function emailOk(em) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em || '');
  }

  // Inline message box right under the clicked buy button (created once
  // per button, reused for the email prompt and for checkout errors).
  function buyMsgBox(btn) {
    var box = btn.nextElementSibling;
    if (box && box.classList && box.classList.contains('buy-msg')) return box;
    box = document.createElement('div');
    box.className = 'buy-msg';
    box.style.cssText = 'margin-top:10px';
    btn.insertAdjacentElement('afterend', box);
    return box;
  }

  function showBuyMessage(btn, msg, isLink) {
    var box = buyMsgBox(btn);
    box.innerHTML = '';
    var p = document.createElement('p');
    p.style.cssText = 'color:#f87171;margin:0';
    if (isLink) { p.innerHTML = msg; } else { p.textContent = msg; }
    box.appendChild(p);
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  // No saved email: ask for it inline next to the button, instead of
  // failing at the provider with a confusing message.
  function askForEmail(btn, original) {
    var box = buyMsgBox(btn);
    box.innerHTML = '';

    var label = document.createElement('p');
    label.textContent = 'Enter your email to continue to secure checkout:';
    label.style.margin = '0 0 8px';

    var input = document.createElement('input');
    input.type = 'email';
    input.placeholder = 'you@example.com';
    input.setAttribute('aria-label', 'Email for checkout');
    input.style.cssText = 'font:inherit;font-size:15px;padding:10px 12px;border:1px solid #d4d4d4;border-radius:8px;width:min(320px,100%);margin-right:8px';

    var go = document.createElement('button');
    go.type = 'button';
    go.textContent = 'Continue to secure checkout';
    go.className = 'btn';
    go.style.cssText = 'margin-top:8px';

    var err = document.createElement('p');
    err.style.cssText = 'color:#f87171;margin:8px 0 0';
    err.hidden = true;

    go.addEventListener('click', function () {
      var em = input.value.trim();
      if (!emailOk(em)) {
        err.textContent = 'Please enter a valid email first.';
        err.hidden = false;
        input.focus();
        return;
      }
      err.hidden = true;
      startCheckout(btn, original, em, '');
    });

    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); go.click(); } });

    box.appendChild(label);
    box.appendChild(input);
    box.appendChild(go);
    box.appendChild(err);
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    input.focus();
  }

  async function startCheckout(btn, original, email, name) {
    btn.disabled = true;
    btn.textContent = 'Opening secure checkout…';
    try {
      var res = await fetch('/api/checkout?provider=kashier', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product: 'ai-lead-machine', provider: 'kashier', email: email, name: name || undefined })
      });

      var data = await res.json().catch(function () { return {}; });

      if (data.checkout_url) {
        window.location.href = data.checkout_url;
        return;
      }

      if (data.waitlist_url) {
        showBuyMessage(btn, 'Checkout opens soon — <a href="' + data.waitlist_url + '">join the waitlist</a> and we will email you the moment it is live.', true);
      } else if (data.error) {
        showBuyMessage(btn, data.error);
      } else {
        showBuyMessage(btn, data.message || 'Checkout is not available right now. Please try again, or email hello@ceyo.si.');
      }
    } catch (err) {
      showBuyMessage(btn, 'Could not reach checkout right now. Please try again, or email hello@ceyo.si.');
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  }

  document.querySelectorAll('[data-buy]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var saved = savedLeadEmail();
      if (saved) { startCheckout(btn, btn.textContent, saved.email, saved.name); return; }
      askForEmail(btn, btn.textContent);
    });
  });

})();
