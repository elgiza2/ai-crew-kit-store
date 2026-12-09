// AI Lead Machine — storefront logic
// Email capture: saves locally, then tries POST /api/lead (graceful fallback).
// Delivery: the free starter pack is an instant download — after a successful
// signup the page shows a direct link to /starter-pack.pdf (no email service
// is wired yet, so the page never promises "in your inbox").
// Buy: calls POST /api/checkout (provider "dodo" by default, or the button's
// data-provider, e.g. "kashier"), which returns a checkout URL when payments
// are configured, or a waitlist message when they are not yet.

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

  var checkoutMsg = document.getElementById('checkout-msg');

  function showCheckout(msg, isLink) {
    if (!checkoutMsg) return;
    checkoutMsg.hidden = false;
    if (isLink) { checkoutMsg.innerHTML = msg; } else { checkoutMsg.textContent = msg; }
  }

  // Email the visitor already gave us via the free starter-pack form
  // (saved in localStorage by the lead form). Checkout providers need a
  // real customer email — Kashier rejects the session without one.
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

  // No saved email: ask for it inline next to the pricing, instead of
  // failing at the provider with a confusing message.
  function askForEmail(provider, btn, original) {
    checkoutMsg.hidden = false;
    checkoutMsg.innerHTML = '';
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
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
        err.textContent = 'Please enter a valid email first.';
        err.hidden = false;
        input.focus();
        return;
      }
      err.hidden = true;
      startCheckout(provider, btn, original, em, '');
    });
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); go.click(); } });
    checkoutMsg.appendChild(label);
    checkoutMsg.appendChild(input);
    checkoutMsg.appendChild(go);
    checkoutMsg.appendChild(err);
    checkoutMsg.scrollIntoView({ behavior: 'smooth', block: 'center' });
    input.focus();
  }

  async function startCheckout(provider, btn, original, email, name) {
    btn.disabled = true;
    btn.textContent = 'Opening secure checkout…';
    try {
      var res = await fetch('/api/checkout?provider=' + encodeURIComponent(provider), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product: 'ai-lead-machine', provider: provider, email: email, name: name || undefined })
      });
      var data = await res.json().catch(function () { return {}; });
      if (data.checkout_url) {
        window.location.href = data.checkout_url;
        return;
      }
      if (data.waitlist_url) {
        showCheckout('Checkout opens soon — <a href="' + data.waitlist_url + '">join the waitlist</a> and we will email you the moment it is live.', true);
      } else if (data.error) {
        showCheckout(data.error);
      } else {
        showCheckout(data.message || 'Checkout is not available right now. Please try again, or email hello@ceyo.si.');
      }
    } catch (err) {
      showCheckout('Could not reach checkout right now. Please try again, or email hello@ceyo.si.');
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  }

  document.querySelectorAll('[data-buy]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var provider = btn.getAttribute('data-provider') || 'dodo';
      var saved = savedLeadEmail();
      if (saved) { startCheckout(provider, btn, btn.textContent, saved.email, saved.name); return; }
      askForEmail(provider, btn, btn.textContent);
    });
  });
})();
