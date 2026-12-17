import Lenis from '/vendor/lenis/lenis.mjs';
import { reducedMotion } from './dom.js';

const clamp = (min, v, max) => Math.min(max, Math.max(min, v));
// Gentle start, long soft landing: used for every programmatic scroll (anchors, Home/End, Space).
const easeOut = (t) => 1 - Math.pow(1 - t, 4);

/**
 * Smooth wheel scrolling and the GSAP/ScrollTrigger bridge. Does nothing under reduced motion.
 *
 * One smoothing layer only: Lenis eases the wheel; the pinned scene follows the scroll position almost directly
 * (see pull.js), so the two never stack into a floaty trail. Touch keeps the browser's own momentum, which is what
 * a thumb expects, and ScrollTrigger gets a short scrub there instead.
 */
export function initMotion(lenisRef) {
  const { gsap, ScrollTrigger } = window;
  if (!gsap || !ScrollTrigger) return null;
  gsap.registerPlugin(ScrollTrigger);
  if (reducedMotion.matches) return { gsap, ScrollTrigger, lenis: null };
  // A phone's address bar showing and hiding resizes the viewport mid-scroll; re-measuring then makes the pin jump.
  ScrollTrigger.config({ ignoreMobileResize: true });

  const lenis = new Lenis({
    lerp: 0.1,
    wheelMultiplier: 1,
    smoothWheel: true,
    syncTouch: false,
    autoRaf: false,
  });
  lenisRef.set(lenis);
  lenis.on('scroll', ScrollTrigger.update);
  // Pinning adds scroll length. Lenis re-measures on its own only after a 250 ms debounce, and until then Home, End,
  // Space and anchor links would stop short; so re-measure whenever ScrollTrigger has re-measured.
  ScrollTrigger.addEventListener('refresh', () => lenis.dimensions.resize());
  gsap.ticker.add((time) => lenis.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);
  return { gsap, ScrollTrigger, lenis };
}

/** Duration that grows with distance but never feels slow: 0.9s for a short hop, 1.8s across the whole page. */
function travel(from, to) {
  return clamp(0.9, 0.7 + Math.abs(to - from) / 4200, 1.8);
}

/**
 * Where the page must scroll to for a section to start just under the header. The pinned scene is measured from its
 * pin spacer: the scene itself moves while it is pinned, so its own box says nothing about where it begins.
 */
function anchorTop(target) {
  const box = target.parentElement?.classList.contains('pin-spacer') ? target.parentElement : target;
  const abs = box.getBoundingClientRect().top + window.scrollY;
  if (target.id === 'pull') return abs;
  return abs - (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0);
}

/** Same-page links go through Lenis when it is running, so the pinned section measures correctly. */
export function wireAnchors(lenis) {
  document.addEventListener('click', (e) => {
    const link = e.target instanceof Element ? e.target.closest('a[href^="#"]') : null;
    if (!link) return;
    const id = link.getAttribute('href').slice(1);
    const target = id ? document.getElementById(id) : null;
    if (!target) return;
    e.preventDefault();
    if (lenis) {
      const to = clamp(0, anchorTop(target), lenis.limit);
      lenis.scrollTo(to, { duration: travel(lenis.scroll, to), easing: easeOut });
    } else {
      target.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
    target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
    history.replaceState(null, '', `#${id}`);
  });
}

/**
 * Space, Shift+Space, PageUp, PageDown, Home and End glide instead of jumping, but only when nothing that wants the
 * key has focus (a field, a button, a link, an open panel). Arrow keys, Tab and everything else stay native.
 */
export function wireKeys(lenis) {
  if (!lenis) return;
  document.addEventListener('keydown', (e) => {
    // Tab moves focus and the browser scrolls the new target into view by itself: a glide still running would drag the
    // page back off it, so stop the glide where it is first.
    if (e.key === 'Tab' && lenis.isScrolling) lenis.scrollTo(lenis.scroll, { immediate: true, force: true });
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || lenis.isStopped) return;
    const t = e.target;
    if (t !== document.body && t !== document.documentElement) return;
    const page = window.innerHeight * 0.88;
    let to = null;
    if (e.key === ' ') to = lenis.targetScroll + (e.shiftKey ? -page : page);
    else if (e.key === 'PageDown') to = lenis.targetScroll + page;
    else if (e.key === 'PageUp') to = lenis.targetScroll - page;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = lenis.limit;
    if (to === null || e.shiftKey && e.key !== ' ') return;
    e.preventDefault();
    lenis.scrollTo(clamp(0, to, lenis.limit), { duration: travel(lenis.scroll, to), easing: easeOut });
  });
}
