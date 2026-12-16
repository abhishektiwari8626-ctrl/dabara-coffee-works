import { reducedMotion } from './dom.js';

/**
 * "Kaapi": weight and width of each letter follow the pointer.
 * On touch screens the same swell is driven by scrolling and by dragging a finger.
 * With reduced motion the word stays at a fixed, heavy weight.
 */
export function initHero() {
  const holder = document.querySelector('[data-letters]');
  if (!holder) return () => {};
  const word = holder.textContent.trim();
  holder.textContent = '';
  const letters = [...word].map((char) => {
    const span = document.createElement('span');
    span.className = 'ch';
    span.textContent = char;
    holder.append(span);
    return span;
  });
  if (reducedMotion.matches) return () => {};

  const hero = document.getElementById('top');
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  let rects = [];
  let fontSize = 300;
  const state = letters.map(() => ({ w: 720, d: 100 }));
  const pointer = { x: -9999, y: -9999, active: false, last: 0 };
  let visible = true;
  let raf = 0;

  const measure = () => {
    fontSize = parseFloat(getComputedStyle(holder).fontSize) || 300;
    rects = letters.map((el) => {
      const r = el.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    });
  };
  measure();
  addEventListener('resize', measure);
  document.fonts?.ready.then(measure);

  const onMove = (e) => {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.active = true;
    pointer.last = performance.now();
  };
  addEventListener('pointermove', onMove, { passive: true });
  addEventListener('pointerleave', () => (pointer.active = false));

  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible && !raf) raf = requestAnimationFrame(tick);
  }).observe(hero);

  const tick = (now) => {
    raf = 0;
    if (!visible) return;
    const t = now / 1000;
    const heroRect = hero.getBoundingClientRect();
    let px;
    let py;
    const idle = !pointer.active || now - pointer.last > 2600;
    if (coarse || idle) {
      // A slow wave drifts across the word; on touch, scrolling pushes it along.
      const scrollPush = coarse ? Math.min(1, Math.max(0, -heroRect.top / Math.max(heroRect.height, 1))) * 2.4 : 0;
      const sweep = 0.5 + 0.5 * Math.sin(t * 0.7 + scrollPush * 3);
      const first = rects[0]?.cx ?? 0;
      const last = rects[rects.length - 1]?.cx ?? 0;
      px = first + (last - first) * sweep;
      py = rects[0]?.cy ?? 0;
    } else {
      px = pointer.x;
      py = pointer.y;
    }
    const reach = fontSize * 0.95;
    letters.forEach((el, i) => {
      const dx = px - rects[i].cx;
      const dy = (py - rects[i].cy) * 0.6;
      const influence = Math.exp(-((dx * dx + dy * dy) / (reach * reach)));
      const targetW = 230 + 570 * influence;
      const targetD = 76 + 24 * influence;
      const s = state[i];
      s.w += (targetW - s.w) * 0.14;
      s.d += (targetD - s.d) * 0.14;
      el.style.fontVariationSettings = `'wght' ${s.w.toFixed(1)}, 'wdth' ${s.d.toFixed(1)}, 'opsz' 96`;
    });
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}
