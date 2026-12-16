import { formatINR } from './catalog.js';
import { productArt } from './art.js';
import { cart } from './cart.js';
import { containFocus, setBackgroundInert, reducedMotion, lockScroll } from './dom.js';

const $ = (id) => document.getElementById(id);

export function initDrawer({ lenisRef }) {
  const drawer = $('cart-drawer');
  const scrim = $('scrim');
  const toggle = $('cart-toggle');
  const body = $('cart-body');
  const foot = $('cart-foot');
  const subtotal = $('cart-subtotal');
  const form = $('cart-form');
  const email = $('cart-email');
  const errorBox = $('cart-error');
  const payBtn = $('cart-pay');
  const countEl = $('cart-count');
  const countSr = $('cart-count-sr');
  let release = null;
  let opener = null;
  let open = false;

  const lineMarkup = ({ id, qty, product }) => `
    <li class="cart-line" data-id="${id}">
      <div class="cart-thumb">${productArt(product.art, { decorative: true })}</div>
      <div>
        <h3>${product.name}</h3>
        <p class="cart-unit">${formatINR(product.priceMinor)} each</p>
        <div class="stepper" role="group" aria-label="Quantity of ${product.name}">
          <button type="button" data-act="dec" aria-label="Remove one ${product.name}">&minus;</button>
          <output aria-live="polite">${qty}</output>
          <button type="button" data-act="inc" aria-label="Add one more ${product.name}">+</button>
        </div>
      </div>
      <div>
        <p class="cart-line-price">${formatINR(qty * product.priceMinor)}</p>
        <button class="cart-remove" type="button" data-act="remove" aria-label="Remove ${product.name} from cart">Remove</button>
      </div>
    </li>`;

  function render() {
    const lines = cart.lines();
    const count = cart.count();
    countEl.textContent = String(count);
    countSr.textContent = `, ${count} ${count === 1 ? 'item' : 'items'}`;
    subtotal.textContent = formatINR(cart.total());
    foot.dataset.empty = String(lines.length === 0);
    body.innerHTML = lines.length
      ? `<ul>${lines.map(lineMarkup).join('')}</ul>`
      : `<div class="cart-empty"><p>Your cart is empty. The coffee is on the shelf.</p><button class="btn" type="button" data-act="close">Back to the shelf</button></div>`;
  }

  function show() {
    if (open) return;
    open = true;
    opener = document.activeElement;
    render();
    drawer.hidden = false;
    scrim.hidden = false;
    setBackgroundInert(true);
    lenisRef.get()?.stop();
    lockScroll(true);
    requestAnimationFrame(() => {
      drawer.classList.add('is-open');
      scrim.classList.add('is-open');
    });
    release = containFocus(drawer);
    (cart.count() ? $('cart-close') : body.querySelector('button') || $('cart-close')).focus({ preventScroll: true });
  }

  function hide() {
    if (!open) return;
    open = false;
    drawer.classList.remove('is-open');
    scrim.classList.remove('is-open');
    release?.();
    setBackgroundInert(false);
    lenisRef.get()?.start();
    lockScroll(false);
    const done = () => {
      drawer.hidden = true;
      scrim.hidden = true;
    };
    if (reducedMotion.matches) done();
    else setTimeout(done, 460);
    (opener && document.contains(opener) ? opener : toggle).focus({ preventScroll: true });
  }

  toggle.addEventListener('click', show);
  $('cart-close').addEventListener('click', hide);
  scrim.addEventListener('click', hide);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) {
      e.stopPropagation();
      hide();
    }
  });

  body.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const line = btn.closest('.cart-line');
    const id = line?.dataset.id;
    const current = cart.lines().find((l) => l.id === id);
    if (btn.dataset.act === 'close') hide();
    if (btn.dataset.act === 'inc') cart.setQty(id, current.qty + 1);
    if (btn.dataset.act === 'dec') cart.setQty(id, current.qty - 1);
    if (btn.dataset.act === 'remove') cart.remove(id);
  });

  let lastCount = cart.count();
  cart.subscribe((change) => {
    render();
    const count = cart.count();
    if (count !== lastCount && change.type !== 'clear') {
      countEl.classList.remove('is-bump');
      void countEl.offsetWidth;
      countEl.classList.add('is-bump');
    }
    lastCount = count;
    if (open && count > 0 && change.id) {
      const out = body.querySelector(`[data-id="${change.id}"] [data-act="${change.type === 'remove' ? 'remove' : 'inc'}"]`);
      (out || body.querySelector('button'))?.focus({ preventScroll: true });
    }
  });
  countEl.addEventListener('animationend', () => countEl.classList.remove('is-bump'));
  render();

  const showError = (message) => {
    errorBox.textContent = message;
    errorBox.hidden = false;
    email.setAttribute('aria-invalid', 'true');
    email.focus();
  };
  email.addEventListener('input', () => {
    errorBox.hidden = true;
    email.removeAttribute('aria-invalid');
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const address = email.value.trim();
    if (cart.count() === 0) return;
    if (!address || !email.checkValidity()) {
      showError(address ? 'That email address does not look right. Check it for typos, for example name@example.com.' : 'Enter the email address where we should send your receipt.');
      return;
    }
    payBtn.disabled = true;
    payBtn.textContent = 'Creating your bill';
    errorBox.hidden = true;
    const random = crypto.getRandomValues(new Uint8Array(4));
    const correlationId = `dab-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${[...random].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ correlationId, customerEmail: address, amountMinor: cart.total(), currency: 'INR', items: cart.toOrderItems() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status !== 201) {
        throw new Error(
          res.status === 400
            ? `The shop could not accept this order (${(data.details || []).join('; ') || 'invalid details'}). Check your email address and cart, then try again.`
            : 'The shop could not save your order. Nothing was charged. Please try again in a moment.',
        );
      }
      cart.clear();
      window.location.assign(`/checkout/${encodeURIComponent(correlationId)}`);
    } catch (err) {
      payBtn.disabled = false;
      payBtn.textContent = 'Pay with UPI';
      showError(err instanceof TypeError ? 'We could not reach the shop. Check your connection and try again. Nothing was charged.' : err.message);
    }
  });

  return { open: show, close: hide, isOpen: () => open };
}
