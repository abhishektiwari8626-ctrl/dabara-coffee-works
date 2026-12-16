import { PRODUCTS, getProduct } from './catalog.js';

const KEY = 'dabara:cart:v1';
const MAX_QTY = 20;

function load() {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(parsed)
      ? parsed.filter((l) => getProduct(l?.id) && Number.isInteger(l.qty) && l.qty > 0).map((l) => ({ id: l.id, qty: Math.min(l.qty, MAX_QTY) }))
      : [];
  } catch {
    return [];
  }
}

let lines = load();
const listeners = new Set();

function commit(change) {
  try {
    localStorage.setItem(KEY, JSON.stringify(lines));
  } catch {
    /* private mode: the cart simply lasts for this page */
  }
  for (const fn of listeners) fn(change);
}

export const cart = {
  lines: () => lines.map((l) => ({ ...l, product: getProduct(l.id) })),
  count: () => lines.reduce((n, l) => n + l.qty, 0),
  total: () => lines.reduce((sum, l) => sum + l.qty * getProduct(l.id).priceMinor, 0),
  add(id, qty = 1) {
    if (!getProduct(id)) return;
    const line = lines.find((l) => l.id === id);
    if (line) line.qty = Math.min(MAX_QTY, line.qty + qty);
    else lines.push({ id, qty: Math.min(MAX_QTY, qty) });
    commit({ type: 'add', id });
  },
  setQty(id, qty) {
    const line = lines.find((l) => l.id === id);
    if (!line) return;
    if (qty <= 0) lines = lines.filter((l) => l.id !== id);
    else line.qty = Math.min(MAX_QTY, qty);
    commit({ type: 'set', id });
  },
  remove(id) {
    lines = lines.filter((l) => l.id !== id);
    commit({ type: 'remove', id });
  },
  clear() {
    lines = [];
    commit({ type: 'clear' });
  },
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Only product ids the shelf knows about may ever reach the server. */
  toOrderItems: () => lines.filter((l) => PRODUCTS.some((p) => p.id === l.id)).map((l) => ({ id: l.id, qty: l.qty })),
};
