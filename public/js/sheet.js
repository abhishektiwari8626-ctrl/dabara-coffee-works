import { formatINR, getProduct } from './catalog.js';
import { productArt } from './art.js';
import { cart } from './cart.js';
import { containFocus, setBackgroundInert, reducedMotion, toast, lockScroll } from './dom.js';

const $ = (id) => document.getElementById(id);

export function initSheet({ lenisRef }) {
  const sheet = $('sheet');
  const artBox = $('sheet-art');
  const copy = $('sheet-copy');
  let release = null;
  let opener = null;
  let originArt = null;
  let open = false;

  function fill(product) {
    artBox.innerHTML = productArt(product.art);
    copy.innerHTML = `
      <p class="sheet-kind">${product.kind}</p>
      <h2 id="sheet-title">${product.name}</h2>
      <p class="sheet-summary">${product.summary}</p>
      <p>${product.detail}</p>
      <ul class="sheet-notes">${product.notes.map((n) => `<li>${n}</li>`).join('')}</ul>
      <div class="sheet-buy">
        <span class="price">${formatINR(product.priceMinor)}</span>
        <button class="btn btn-primary" type="button" id="sheet-add">Add to cart</button>
      </div>`;
    $('sheet-add').addEventListener('click', () => {
      cart.add(product.id);
      toast(`Added ${product.name}`);
    });
  }

  function reveal(product, originEl) {
    open = true;
    fill(product);
    sheet.hidden = false;
    sheet.scrollTop = 0;
    setBackgroundInert(true);
    lockScroll(true);
    lenisRef.get()?.stop();
    release = containFocus(sheet);
    $('sheet-close').focus({ preventScroll: true });
  }

  function openSheet(id, originEl) {
    const product = getProduct(id);
    if (!product || open) return;
    opener = originEl;
    originArt = originEl?.closest('.tile')?.querySelector('.tile-art .art') ?? null;
    if (document.startViewTransition && !reducedMotion.matches && originArt) {
      originArt.style.viewTransitionName = 'product-art';
      const transition = document.startViewTransition(() => {
        originArt.style.viewTransitionName = '';
        reveal(product, originEl);
        const target = artBox.querySelector('.art');
        if (target) target.style.viewTransitionName = 'product-art';
      });
      transition.finished.finally(() => {
        const target = artBox.querySelector('.art');
        if (target) target.style.viewTransitionName = '';
      });
    } else {
      reveal(product, originEl);
      if (!reducedMotion.matches) sheet.classList.add('is-fading');
    }
  }

  function finishClose() {
    sheet.hidden = true;
    sheet.classList.remove('is-fading', 'is-fading-out');
    setBackgroundInert(false);
    lockScroll(false);
    lenisRef.get()?.start();
    (opener && document.contains(opener) ? opener : document.getElementById('shelf-grid')).focus?.({ preventScroll: true });
  }

  function close() {
    if (!open) return;
    open = false;
    release?.();
    const art = artBox.querySelector('.art');
    if (document.startViewTransition && !reducedMotion.matches && originArt && document.contains(originArt)) {
      if (art) art.style.viewTransitionName = 'product-art';
      const transition = document.startViewTransition(() => {
        if (art) art.style.viewTransitionName = '';
        finishClose();
        originArt.style.viewTransitionName = 'product-art';
      });
      transition.finished.finally(() => {
        originArt.style.viewTransitionName = '';
      });
    } else if (!reducedMotion.matches) {
      sheet.classList.remove('is-fading');
      sheet.classList.add('is-fading-out');
      setTimeout(finishClose, 240);
    } else {
      finishClose();
    }
  }

  $('sheet-close').addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) close();
  });
  return { open: openSheet, close };
}
