import { reducedMotion } from './dom.js';

/** A trailing ring on fine-pointer desktops. The real cursor always stays visible. */
export function initCursor() {
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches || reducedMotion.matches) return;
  const el = document.getElementById('cursor');
  const label = document.getElementById('cursor-label');
  document.body.classList.add('has-cursor');
  let x = 0;
  let y = 0;
  let tx = 0;
  let ty = 0;
  let started = false;

  addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    tx = e.clientX;
    ty = e.clientY;
    if (!started) {
      x = tx;
      y = ty;
      started = true;
      el.classList.add('is-on');
    }
  });
  document.addEventListener('mouseleave', () => el.classList.remove('is-on'));
  document.addEventListener('mouseenter', () => started && el.classList.add('is-on'));

  document.addEventListener('pointerover', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    const labelled = target?.closest('[data-cursor]');
    const link = target?.closest('a, button, summary, input, label');
    el.classList.toggle('is-label', Boolean(labelled));
    el.classList.toggle('is-link', !labelled && Boolean(link));
    el.classList.toggle('is-on-dark', Boolean(target?.closest('.pull, .site-footer, .ticker, .preloader')) && !labelled);
    label.textContent = labelled ? labelled.dataset.cursor : '';
  });

  const loop = () => {
    x += (tx - x) * 0.24;
    y += (ty - y) * 0.24;
    el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    requestAnimationFrame(loop);
  };
  loop();
}
