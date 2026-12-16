import { reducedMotion } from './dom.js';

const finish = () => {
  document.documentElement.setAttribute('data-intro', 'done');
  try {
    sessionStorage.setItem('dabara:intro', '1');
  } catch {
    /* nothing to remember */
  }
};

/**
 * First visit in a session only: a short pour fills the cup, the curtain lifts, hero lines slide up.
 * Skippable with a click, a tap or any key. Never holds focus.
 */
export function playIntro(gsap) {
  const root = document.documentElement;
  if (root.getAttribute('data-intro') !== 'play') return Promise.resolve();
  if (!gsap || reducedMotion.matches) {
    finish();
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const pre = document.getElementById('preloader');
    const reveals = gsap.utils.toArray('.hero-letters, [data-reveal]');
    const arc = document.querySelector('.hero-arc');
    const sticker = document.querySelector('.sticker');
    let done = false;

    const cleanup = () => {
      if (done) return;
      done = true;
      gsap.set(reveals, { clearProps: 'all' });
      gsap.set(sticker, { clearProps: 'opacity' });
      gsap.set(arc, { clearProps: 'clipPath' });
      pre.style.display = 'none';
      finish();
      removeEventListener('keydown', skip, true);
      removeEventListener('pointerdown', skip, true);
      resolve();
    };

    const tl = gsap.timeline({ onComplete: cleanup, defaults: { ease: 'power3.out' } });
    // The arc is revealed top to bottom with a clip, so the finished line is always the whole line.
    gsap.set(arc, { clipPath: 'inset(0% 0% 100% 0%)' });
    tl.fromTo('.preloader-fill', { y: 125 }, { y: 0, duration: 1.05, ease: 'power2.inOut' })
      .fromTo('.preloader-word', { opacity: 0, y: 20, letterSpacing: '0.08em' }, { opacity: 1, y: 0, letterSpacing: '-0.04em', duration: 0.8 }, 0.1)
      .to(pre, { yPercent: -100, duration: 0.8, ease: 'power3.inOut' }, '+=0.15')
      .to('.hero-letters', { y: 0, opacity: 1, duration: 1.0, ease: 'power4.out' }, '-=0.35')
      .to('[data-reveal]', { y: 0, opacity: 1, duration: 0.8, stagger: 0.12 }, '-=0.65')
      .to(sticker, { opacity: 1, duration: 0.5 }, '-=0.5')
      .to(arc, { clipPath: 'inset(0% 0% 0% 0%)', duration: 1.8, ease: 'power2.inOut' }, '-=1.2');

    function skip() {
      tl.progress(1);
    }
    addEventListener('keydown', skip, true);
    addEventListener('pointerdown', skip, true);
    document.getElementById('preloader-skip').addEventListener('click', skip);
  });
}
