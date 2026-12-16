// Small shared helpers: reduced motion, focus containment, inert background, toast.

export const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, summary, [tabindex]:not([tabindex="-1"])';

export function focusables(root) {
  return [...root.querySelectorAll(FOCUSABLE)].filter((el) => !el.closest('[hidden]') && el.getClientRects().length > 0);
}

/** Keep Tab and Shift+Tab inside `root` while it is open. Returns a function that releases it. */
export function containFocus(root) {
  const onKey = (event) => {
    if (event.key !== 'Tab') return;
    const items = focusables(root);
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  };
  document.addEventListener('keydown', onKey);
  return () => document.removeEventListener('keydown', onKey);
}

const BACKGROUND = ['#main', '#site-header', '.site-footer'];
export function setBackgroundInert(on) {
  for (const sel of BACKGROUND) {
    const el = document.querySelector(sel);
    if (el) el.toggleAttribute('inert', on);
  }
}

let toastTimer;
export function toast(message) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-visible'), 2200);
}

export function lockScroll(on) {
  document.documentElement.classList.toggle('is-locked', on);
}
