import { formatINR } from './catalog.js';
import { BRAND_MARK } from './art.js';
import { initScrollLine } from './scrollline.js';

const $ = (id) => document.getElementById(id);
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const config = JSON.parse(document.getElementById('app-config')?.textContent || '{}');
const correlationId = decodeURIComponent(location.pathname.split('/').filter(Boolean).pop() || '');

$('brand-mark').innerHTML = BRAND_MARK;
initScrollLine();

const chit = $('chit');
const statusEl = $('status');
const statusText = $('status-text');
let order = null;
let pollTimer = null;
let paid = false;

/**
 * Tells tests (and anything else that needs to know) that the page has finished its first load:
 * the bill is drawn and, when the shop can take payment, the QR code is in the DOM.
 * data-view says which state it settled in.
 */
function markReady(view) {
  chit.dataset.view = view;
  chit.dataset.ready = '1';
}

function setStatus(text, state = 'waiting') {
  statusText.textContent = text;
  statusEl.dataset.state = state;
}

async function getJson(path, init) {
  const res = await fetch(path, init);
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* empty body */
  }
  return { status: res.status, body };
}

function renderOrder(o) {
  $('bill-no').textContent = o.orderId;
  $('bill-date').textContent = new Date(o.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  $('bill-total').textContent = formatINR(o.amountMinor);
  $('pay-amount').textContent = formatINR(o.amountMinor);
  $('bill-email').textContent = o.customerEmail;
  $('payee-name').textContent = config.merchantName || 'Dabara Coffee Works';
  const lines = o.items?.length
    ? o.items.map((i) => `<li><span class="qty">${i.qty}</span><span class="name"><span>${escapeHtml(i.name)}</span></span><span class="amt">${formatINR(i.qty * i.unitMinor)}</span></li>`)
    : [`<li><span class="qty">1</span><span class="name"><span>Order ${escapeHtml(o.orderId)}</span></span><span class="amt">${formatINR(o.amountMinor)}</span></li>`];
  $('line-items').innerHTML = lines.join('');
  document.title = `Bill ${o.orderId} | Dabara Coffee Works`;
  chit.setAttribute('aria-busy', 'false');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function showNotFound() {
  chit.setAttribute('aria-busy', 'false');
  markReady('not-found');
  document.title = 'Bill not found | Dabara Coffee Works';
  $('chit-title').textContent = 'We could not find this bill';
  // Nothing to show about a bill that does not exist: no number, date, lines, total or payment panel.
  for (const el of chit.querySelectorAll('.chit-meta, .chit-body')) el.hidden = true;
  $('testmode').hidden = true;
  setStatus('Check the address, or start a new order from the shelf. Nothing was charged.', 'idle');
}

async function loadPayee() {
  const { status, body } = await getJson(`/api/checkout/${encodeURIComponent(correlationId)}/qr`);
  if (status === 200 && $('qr-frame').querySelector('svg')) {
    $('payee-vpa').textContent = body.payeeVpa;
    const link = $('open-upi');
    link.href = body.upiUri;
    link.hidden = false;
    return 'ok';
  }
  return status === 503 ? 'not-configured' : 'error';
}

/** The shop cannot take payment: calm words, a disabled state, nothing that looks like it is waiting. */
function showUnavailable(setupMissing) {
  $('qr-frame').remove();
  $('pay-title').textContent = 'Payment is not available';
  document.querySelector('#pay-panel .pay-grid').hidden = true;
  $('open-upi').hidden = true;
  $('pay-panel').classList.add('is-unavailable');
  $('pay-unavailable-text').textContent = setupMissing
    ? 'This shop has not finished setting up payments. Please contact the store.'
    : 'We could not load the payment details. Please reload the page, or contact the store. Nothing has been charged.';
  $('pay-unavailable').hidden = false;
  $('testmode').hidden = true;
  setStatus('Nothing has been charged. This bill will be here when the shop is ready.', 'idle');
}

function showPaid(o, { animate }) {
  if (paid) return;
  paid = true;
  clearInterval(pollTimer);
  $('failure').hidden = true;
  $('testmode').hidden = true;
  setStatus('Payment received', 'idle');
  $('ok-order').textContent = o.orderId;
  $('ok-amount').textContent = formatINR(o.amountMinor);
  $('ok-mail').textContent = `Receipt sent to ${o.customerEmail}`;
  const success = $('success');
  const reveal = () => {
    success.hidden = false;
    document.title = 'Payment Confirmed · Receipt Sent! | Dabara Coffee Works';
    requestAnimationFrame(() => {
      success.classList.add('is-open');
      success.focus({ preventScroll: true });
    });
    // Once the green screen has covered the bill, take the bill out of reach of keyboards and screen readers.
    setTimeout(() => document.querySelectorAll('.site-header, #main').forEach((el) => el.setAttribute('inert', '')), reduced ? 50 : 1000);
  };
  if (!animate) {
    chit.classList.add('is-paid');
    reveal();
    return;
  }
  chit.classList.add('is-paid', 'is-stamped');
  setTimeout(reveal, reduced ? 250 : 1500);
}

function showFailure(reason) {
  setStatus('Payment not confirmed', 'error');
  $('failure').hidden = false;
  $('failure-reason').textContent = reason;
  $('failure-fix').textContent = 'Your order is saved. Press Try again in a moment; you will not be charged twice.';
  $('failure').scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
  $('failure-retry').focus({ preventScroll: true });
}

async function poll() {
  try {
    const { status, body } = await getJson(`/api/orders/${encodeURIComponent(correlationId)}`);
    if (status === 200 && body.status === 'CONFIRMED') {
      order = body;
      showPaid(body, { animate: true });
    } else if (status === 200 && statusEl.dataset.state === 'offline') {
      setStatus('Waiting for your payment', 'waiting');
    } else if (status === 404) {
      showNotFound();
      clearInterval(pollTimer);
    }
  } catch {
    if (!paid) setStatus('We could not reach the shop. Still trying every 2 seconds.', 'offline');
  }
}

async function simulate() {
  const button = $('simulate');
  button.disabled = true;
  button.textContent = 'Confirming payment';
  $('failure').hidden = true;
  try {
    const { status, body } = await getJson(`/api/checkout/${encodeURIComponent(correlationId)}/test-confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    if (status === 200 && body.status === 'CONFIRMED') {
      showPaid({ ...order, ...body, orderId: body.orderId || order.orderId }, { animate: true });
    } else {
      showFailure(body?.error || `The shop answered with an unexpected error (HTTP ${status}).`);
    }
  } catch {
    showFailure('The shop could not be reached, so the payment was not confirmed.');
  } finally {
    button.disabled = false;
    button.textContent = 'Test mode: simulate UPI payment';
  }
}

async function start() {
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(correlationId)) return showNotFound();
  let result;
  try {
    result = await getJson(`/api/orders/${encodeURIComponent(correlationId)}`);
  } catch {
    chit.setAttribute('aria-busy', 'false');
    setStatus('We could not reach the shop. Check your connection and reload this page. Nothing was charged.', 'error');
    markReady('error');
    return;
  }
  if (result.status === 404) return showNotFound();
  if (result.status !== 200) {
    chit.setAttribute('aria-busy', 'false');
    setStatus('The shop could not load this bill. Reload the page in a moment. Nothing was charged.', 'error');
    markReady('error');
    return;
  }
  order = result.body;
  renderOrder(order);
  if (order.status === 'CONFIRMED') {
    $('pay-panel').hidden = false;
    showPaid(order, { animate: false });
    markReady('paid');
    return;
  }
  let payee = 'error';
  try {
    payee = await loadPayee();
  } catch {
    /* treated as an error below */
  }
  if (payee !== 'ok') {
    showUnavailable(payee === 'not-configured');
    markReady('unavailable');
    return;
  }
  setStatus('Waiting for your payment. We check every 2 seconds.', 'waiting');
  if (config.testMode) $('testmode').hidden = false;
  pollTimer = setInterval(poll, 2000);
  markReady('pay');
}

$('simulate').addEventListener('click', simulate);
$('failure-retry').addEventListener('click', simulate);
start();
