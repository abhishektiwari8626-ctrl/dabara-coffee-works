import Lenis from '/vendor/lenis/lenis.mjs';
import { reducedMotion } from './dom.js';

/** Smooth scrolling and the GSAP/ScrollTrigger bridge. Does nothing under reduced motion. */
export function initMotion(lenisRef) {
  const { gsap, ScrollTrigger } = window;
  if (!gsap || !ScrollTrigger) return null;
  gsap.registerPlugin(ScrollTrigger);
  if (reducedMotion.matches) return { gsap, ScrollTrigger, lenis: null };

  const lenis = new Lenis({ lerp: 0.1, wheelMultiplier: 1, smoothWheel: true, autoRaf: false });
  lenisRef.set(lenis);
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((time) => lenis.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);
  return { gsap, ScrollTrigger, lenis };
}

/** Same-page links go through Lenis when it is running, so the pinned section measures correctly. */
export function wireAnchors(lenis) {
  const header = document.getElementById('site-header');
  document.addEventListener('click', (e) => {
    const link = e.target instanceof Element ? e.target.closest('a[href^="#"]') : null;
    if (!link) return;
    const id = link.getAttribute('href').slice(1);
    const target = id ? document.getElementById(id) : null;
    if (!target) return;
    e.preventDefault();
    if (lenis) lenis.scrollTo(target, { offset: id === 'pull' ? 0 : -(header.offsetHeight + 8), duration: 1.4 });
    else target.scrollIntoView({ behavior: 'auto', block: 'start' });
    target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
    history.replaceState(null, '', `#${id}`);
  });
}
