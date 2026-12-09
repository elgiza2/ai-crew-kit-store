// AI Lead Machine — storefront logic
// Email capture: saves locally, then tries POST /api/lead (graceful fallback).
// Delivery: the free starter pack is an instant download — after a successful
// signup the page shows a direct link to /starter-pack.pdf (no email service
// is wired yet, so the page never promises "in your inbox").
// Buy: ONE on-site checkout. Every [data-buy] button opens the payment form
// in the pricing card; the form posts email + card to POST /api/pay, which
// charges the card through the Kashier Direct API server-side. The buyer is
// never sent to a hosted checkout page. 3-D Secure (common for Egyptian
// cards) opens inside an on-page iframe and reports back by postMessage.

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

  // ---------- on-site checkout ----------
  var payWrap = document.getElementById('pay-form-wrap');
  var payForm = document.getElementById('pay-form');
  var payError = document.getElementById('pay-error');
  var paySuccess = document.getElementById('pay-success');
  var threedsWrap = document.getElementById('threeds-wrap');
  var threedsFrame = document.getElementById('pay-3ds-frame');
  var payBtn = document.getElementById('pay-btn');
  var savedName = '';

  if (!payForm) return; // checkout markup absent — nothing to wire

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

  function showPayError(msg) {
    payError.hidden = false;
    payError.textContent = msg;
    payError.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function hidePayError() { payError.hidden = true; payError.textContent = ''; }

  function openPayForm() {
    paySuccess.hidden = true;
    threedsWrap.hidden = true;
    hidePayError();
    payWrap.hidden = false;
    var saved = savedLeadEmail();
    var emailInput = document.getElementById('pay-email');
    if (saved) {
      emailInput.value = saved.email;
      savedName = saved.name || ''; if (!document.getElementById('pay-card-name').value) document.getElementById('pay-card-name').value = saved.name || '';
    }
    payWrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
    (saved && emailInput.value ? document.getElementById('pay-card-number') : emailInput).focus();
  }

  function showPaySuccess(data) {
    payWrap.hidden = true;
    threedsWrap.hidden = true;
    hidePayError();
    var email = (data && data.email) || document.getElementById('pay-email').value.trim();
    var ref = (data && (data.orderReference || data.transactionId)) || '';
    document.getElementById('pay-success-email').textContent = email;
    document.getElementById('pay-success-ref').textContent = ref ? 'Order ' + ref : '';
    paySuccess.hidden = false;
    paySuccess.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  // --- input formatting ---
  var cardInput = document.getElementById('pay-card-number');
  var expiryInput = document.getElementById('pay-expiry');
  var cvvInput = document.getElementById('pay-cvv');

  cardInput.addEventListener('input', function () {
    var d = cardInput.value.replace(/\D/g, '').slice(0, 19);
    cardInput.value = d.replace(/(\d{4})(?=\d)/g, '$1 ');
  });
  expiryInput.addEventListener('input', function () {
    var d = expiryInput.value.replace(/\D/g, '').slice(0, 4);
    if (d.length >= 3) d = d.slice(0, 2) + '/' + d.slice(2);
    expiryInput.value = d;
  });
  cvvInput.addEventListener('input', function () {
    cvvInput.value = cvvInput.value.replace(/\D/g, '').slice(0, 4);
  });

  function luhnOk(digits) {
    var sum = 0, dbl = false;
    for (var i = digits.length - 1; i >= 0; i--) {
      var d = digits.charCodeAt(i) - 48;
      if (dbl) { d *= 2; if (d > 9) d -= 9; }
      sum += d; dbl = !dbl;
    }
    return digits.length >= 13 && sum % 10 === 0;
  }

  // --- 3-D Secure: Kashier posts a message from the iframe when the bank
  // challenge finishes (docs: /docs/direct-api/3d-secure). The message is a
  // UI signal only — the webhook is what confirms the payment.
  var threedsDone = false;
  function onThreedsMessage(e) {
    var msg = e.data || {};
    if (msg.message !== 'merchantStoreRedirect' || !msg.params || threedsDone) return;
    threedsDone = true;
    threedsWrap.hidden = true;
    if (msg.params.status === 'SUCCESS' &&
        msg.params.response && msg.params.response.card &&
        msg.params.response.card.result === 'SUCCESS') {
      showPaySuccess({ email: document.getElementById('pay-email').value.trim() });
    } else {
      showPayError('3-D Secure authentication did not complete — your card was not charged. Please try again or use a different card.');
    }
  }
  window.addEventListener('message', onThreedsMessage, false);

  function showThreeds(data) {
    payWrap.hidden = true;
    hidePayError();
    threedsDone = false;
    threedsWrap.hidden = false;
    if (data.redirectUrl) {
      threedsFrame.src = data.redirectUrl;
    } else if (data.redirectHtml) {
      threedsFrame.srcdoc = data.redirectHtml;
    }
    threedsWrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  payForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    hidePayError();
    var email = document.getElementById('pay-email').value.trim(); var cardName = document.getElementById('pay-card-name').value.trim() || savedName;
    var number = cardInput.value.replace(/\D/g, '');
    var exp = expiryInput.value.replace(/\D/g, '');
    var cvv = cvvInput.value.replace(/\D/g, '');

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showPayError('Please enter a valid email first.'); return; } if (!cardName) { showPayError('Please enter the name on the card.'); return; }
    if (!luhnOk(number)) { showPayError('Please check the card number — it does not look valid.'); cardInput.focus(); return; }
    if (exp.length !== 4) { showPayError('Please enter the expiry date as MM/YY.'); expiryInput.focus(); return; }
    var mm = parseInt(exp.slice(0, 2), 10), yy = parseInt(exp.slice(2), 10);
    var now = new Date(), curYY = now.getFullYear() % 100, curMM = now.getMonth() + 1;
    if (mm < 1 || mm > 12 || yy < curYY || (yy === curYY && mm < curMM)) {
      showPayError('Please check the card expiry date.'); expiryInput.focus(); return;
    }
    if (!/^\d{3,4}$/.test(cvv)) { showPayError('Please enter the 3-digit security code from the back of your card.'); cvvInput.focus(); return; }

    payBtn.disabled = true;
    var original = payBtn.textContent;
    payBtn.textContent = 'Processing…';
    try {
      var res = await fetch('/api/pay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          product: 'ai-lead-machine',
          email: email,
          name: cardName,
          card: {
            number: number,
            expiryMonth: String(mm).padStart(2, '0'),
            expiryYear: String(yy).padStart(2, '0'),
            cvv: cvv
          }
        })
      });
      var data = await res.json().catch(function () { return {}; });
      if (data.success) { showPaySuccess(data); return; }
      if (data.threeDs) { showThreeds(data); return; }
      if (data.waitlist_url) {
        showPayError('Checkout opens soon — join the waitlist and we will email you the moment it is live.');
        return;
      }
      showPayError(data.error || data.message || 'Payment could not be completed — please try again shortly.');
    } catch (err) {
      showPayError('Could not reach checkout right now. Please try again, or email hello@ceyo.si.');
    } finally {
      payBtn.disabled = false;
      payBtn.textContent = original;
    }
  });

  document.querySelectorAll('[data-buy]').forEach(function (btn) {
    btn.addEventListener('click', function () { openPayForm(); });
  });
})();
