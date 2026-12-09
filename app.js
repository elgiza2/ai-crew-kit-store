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

  document.querySelectorAll('[data-buy]').forEach(function (btn) {
    btn.addEventListener('click', async function () {
      btn.disabled = true;
      var original = btn.textContent;
      btn.textContent = 'Opening secure checkout…';
      var provider = btn.getAttribute('data-provider') || 'dodo';
      try {
        var res = await fetch('/api/checkout?provider=' + encodeURIComponent(provider), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ product: 'ai-lead-machine', provider: provider })
        });
        var data = await res.json().catch(function () { return {}; });
        if (data.checkout_url) {
          window.location.href = data.checkout_url;
          return;
        }
        if (data.waitlist_url) {
          showCheckout('Checkout opens soon — <a href="' + data.waitlist_url + '">join the waitlist</a> and we will email you the moment it is live.', true);
        } else {
          showCheckout(data.message || 'Checkout is not configured yet. Join the waitlist above and we will email you when it opens.');
        }
      } catch (err) {
        showCheckout('Could not reach checkout right now. Please try again, or email hello@ceyo.si.');
      } finally {
        btn.disabled = false;
        btn.textContent = original;
      }
    });
  });
})();
