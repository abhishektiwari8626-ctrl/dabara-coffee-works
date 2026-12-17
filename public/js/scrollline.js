/**
 * The thin line at the right edge that shows how far down the page you are. It replaces the native scrollbar,
 * which is hidden in base.css. Transform only, repainted at most once a frame, and it takes no part in scrolling.
 */
export function initScrollLine() {
  const fill = document.querySelector('#scroll-line span');
  if (!fill) return;
  let max = 1;
  let pending = false;
  const measure = () => (max = Math.max(1, document.documentElement.scrollHeight - innerHeight));
  const paint = () => {
    pending = false;
    fill.style.transform = `scaleY(${Math.min(1, Math.max(0, scrollY / max)).toFixed(4)})`;
  };
  addEventListener(
    'scroll',
    () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(paint);
    },
    { passive: true },
  );
  new ResizeObserver(() => {
    measure();
    paint();
  }).observe(document.body);
  measure();
  paint();
}
