import { PRODUCTS, formatINR } from './catalog.js';
import { SPRITE, BRAND_MARK, productArt } from './art.js';
import { cart } from './cart.js';
import { reducedMotion, toast } from './dom.js';
import { initMotion, wireAnchors, wireKeys } from './motion.js';
import { initHero } from './hero.js';
import { initPull, initPull3D, settlePull } from './pull.js';
import { initCursor } from './cursor.js';
import { initDrawer } from './drawer.js';
import { initSheet } from './sheet.js';
import { playIntro } from './intro.js';
import { initScrollFx } from './scrollfx.js';
import { initScrollLine } from './scrollline.js';

const lenisRef = (() => {
  let instance = null;
  return { get: () => instance, set: (v) => (instance = v) };
})();

document.getElementById('sprite-host').innerHTML = SPRITE;
document.getElementById('brand-mark').innerHTML = BRAND_MARK;

/* Shelf */
const SAVING_MINOR = 64900 + 34900 + 89900 - 149900;
function tileMarkup(product, index) {
  const sticker = product.id === 'starter-kit' ? `<p class="save-sticker">Save<br>${formatINR(SAVING_MINOR)}</p>` : '';
  return `
  <article class="tile tile--${index + 1}" data-id="${product.id}">
    <div class="tile-art" data-cursor="Add">
      ${sticker}
      ${productArt(product.art)}
    </div>
    <div class="tile-info">
      <h3><button class="tile-title" type="button" data-act="details" aria-label="${product.name}, view details">${product.name}</button></h3>
      <p class="tile-kind">${product.kind}. ${product.spec}.</p>
      <p class="tile-blurb">${product.summary}</p>
      <div class="tile-buy">
        <span class="price" aria-label="${formatINR(product.priceMinor).replace('₹', '')} rupees">${formatINR(product.priceMinor)}</span>
        <div class="tile-actions">
          <button class="text-link" type="button" data-act="details" aria-label="Details for ${product.name}">Details</button>
          <button class="btn" type="button" data-act="add" aria-label="Add ${product.name} to cart">Add to cart</button>
        </div>
      </div>
    </div>
  </article>`;
}
document.getElementById('shelf-grid').innerHTML = PRODUCTS.map(tileMarkup).join('');

/* Ticker: CSS animation only. Two identical sets make the loop seamless. */
const KOLAM = '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.6"><ellipse cx="12" cy="12" rx="10" ry="4"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(90 12 12)"/><circle cx="12" cy="12" r="2"/></g></svg>';
const WORDS = [
  ['Kaapi', ''],
  ['காபி', 'tamil'],
  ['Filter kaapi', ''],
  ['ಕಾಫಿ', 'kannada'],
  ['Decoction', ''],
  ['Dabara', ''],
];
const set = (n) =>
  `<div class="ticker-set" data-copy="${n}" ${n === 2 ? 'aria-hidden="true"' : ''}>${[...WORDS, ...WORDS].map(([w, cls]) => `<span class="ticker-item ${cls}" ${cls ? `lang="${cls === 'tamil' ? 'ta' : 'kn'}"` : ''}>${w}${KOLAM}</span>`).join('')}</div>`;
document.getElementById('ticker-track').innerHTML = set(1) + set(2);

/* Product interactions */
const drawer = initDrawer({ lenisRef });
const sheet = initSheet({ lenisRef });
document.getElementById('shelf-grid').addEventListener('click', (e) => {
  const tile = e.target.closest('.tile');
  if (!tile) return;
  const product = PRODUCTS.find((p) => p.id === tile.dataset.id);
  const act = e.target.closest('[data-act]')?.dataset.act;
  const onArt = e.target.closest('.tile-art');
  if (act === 'details') sheet.open(product.id, e.target.closest('[data-act]'));
  else if (act === 'add' || onArt) {
    cart.add(product.id);
    toast(`Added ${product.name}. ${cart.count()} in your cart.`);
  }
});

/* Header shadow once the page moves */
const header = document.getElementById('site-header');
const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 8);
addEventListener('scroll', onScroll, { passive: true });
onScroll();

initScrollLine();

/* Motion */
reducedMotion.addEventListener?.('change', () => location.reload());
const motion = initMotion(lenisRef);
wireAnchors(motion?.lenis ?? null);
wireKeys(motion?.lenis ?? null);
initHero();
initCursor();

if (motion) {
  if (reducedMotion.matches) {
    settlePull(motion.gsap);
  } else {
    initPull(motion);
    initPull3D();
    initScrollFx(motion);
    motion.ScrollTrigger.refresh();
  }
  playIntro(motion.gsap);
} else {
  document.documentElement.setAttribute('data-intro', 'done');
}
document.fonts?.ready.then(() => motion?.ScrollTrigger.refresh());
