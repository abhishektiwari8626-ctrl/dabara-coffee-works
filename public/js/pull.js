import { filterShapeMarkup } from './art.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const el = (name, attrs = {}, parent) => {
  const node = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  parent?.append(node);
  return node;
};

// Seeded so the scene is the same on every visit.
function rng(seed) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/** Populate the scene with beans, grounds and froth bubbles (kept out of the HTML to stay readable). */
function buildScene() {
  const rand = rng(42);
  const beans = document.getElementById('beans');
  for (let i = 0; i < 11; i++) {
    const angle = rand() * Math.PI * 2;
    const radius = Math.sqrt(rand()) * 72;
    const g = el('g', { transform: `translate(${(Math.cos(angle) * radius).toFixed(1)} ${(Math.sin(angle) * radius).toFixed(1)}) rotate(${Math.round(rand() * 180)})` }, beans);
    el('ellipse', { class: 'bean', rx: 17, ry: 11 }, g);
    el('path', { class: 'bean-crease', d: 'M-13 1 Q-5 -6 0 0 T13 -1' }, g);
  }
  const grounds = document.getElementById('grounds');
  for (let i = 0; i < 22; i++) {
    el('circle', { class: 'grain', cx: (196 + rand() * 8).toFixed(1), cy: 470, r: (1.6 + rand() * 1.4).toFixed(1), opacity: 0 }, grounds);
  }
  const froth = document.getElementById('froth');
  for (let i = 0; i < 26; i++) {
    const x = (rand() * 2 - 1) * 92;
    const maxY = 11 * Math.sqrt(Math.max(0, 1 - (x / 100) ** 2));
    el('circle', { class: 'bubble', cx: x.toFixed(1), cy: (-50 + (rand() * 2 - 1) * maxY).toFixed(1), r: (2.5 + rand() * 6).toFixed(1) }, froth);
  }
  document.querySelector('.scene-filter-art').innerHTML = filterShapeMarkup();
}

let built = false;
function buildTimeline(gsap) {
  if (!built) {
    buildScene();
    built = true;
  }
  const tl = gsap.timeline({ paused: true, defaults: { ease: 'power1.inOut' } });

  // 01 Roast: the drum turns and the beans go from green to dark.
  // svgOrigin is in the parent's user space; #roaster is already translated to the drum centre.
  tl.to('#beans', { rotation: 320, svgOrigin: '0 0', duration: 1, ease: 'none' }, 0);
  tl.to('#drum', { rotation: -180, svgOrigin: '0 0', duration: 1, ease: 'none' }, 0);
  tl.to('.bean', { fill: '#7a4a26', duration: 0.55, stagger: 0.03 }, 0.15);

  // 02 Grind: the drum gives way to a mill; grounds fall and pile up.
  tl.to(['#drum', '.scene-drum-outer'], { opacity: 0, duration: 0.2 }, 1.0);
  tl.to('#mill', { opacity: 1, duration: 0.25 }, 1.0);
  tl.to('#beans', { scale: 0.4, y: 30, opacity: 0, duration: 0.45, svgOrigin: '0 0' }, 1.1);
  tl.fromTo('#crank-arm', { scaleX: 1 }, { scaleX: -1, duration: 0.125, repeat: 7, yoyo: true, ease: 'sine.inOut', svgOrigin: '200 362' }, 1.0);
  tl.fromTo('.grain', { y: 0, opacity: 0 }, { y: (i) => 68 + (i % 5) * 4, opacity: 1, duration: 0.28, stagger: 0.035, ease: 'power1.in' }, 1.25);
  tl.fromTo('#pile', { opacity: 0, scaleY: 0 }, { opacity: 1, scaleY: 1, duration: 0.5, svgOrigin: '200 560' }, 1.45);

  // 03 Decoct: the mill steps aside, a filter sits on the tumbler and the decoction drips.
  tl.to('#mill', { opacity: 0, x: -60, duration: 0.4 }, 2.0);
  tl.fromTo('#filter-top', { opacity: 0, y: -50 }, { opacity: 1, y: 0, duration: 0.35 }, 2.0);
  tl.set('#drips', { opacity: 1 }, 2.2);
  gsap.utils.toArray('.drip').forEach((drip, i) => {
    tl.fromTo(drip, { y: 0, opacity: 1 }, { y: 36 + i * 8, opacity: 0, duration: 0.14, repeat: 4, ease: 'power1.in' }, 2.2 + i * 0.05);
  });
  tl.fromTo('#liquid', { attr: { y: 0, height: 130 } }, { attr: { y: -155, height: 285 }, duration: 0.78, ease: 'none' }, 2.15);

  // 04 Pull: lift, tilt, pour in a long arc, and froth forms in the dabara.
  tl.to('#filter-top', { y: -90, opacity: 0, duration: 0.25 }, 3.0);
  tl.set('#drips', { opacity: 0 }, 3.0);
  tl.to('#tumbler-move', { x: -90, y: -230, rotation: 62, svgOrigin: '592 342', duration: 0.55, ease: 'power2.inOut' }, 3.05);
  tl.to('#liquid-counter', { rotation: -62, transformOrigin: '50% 50%', duration: 0.55, ease: 'power2.inOut' }, 3.05);
  tl.to(['#stream', '#stream-glow'], { strokeDashoffset: 0, duration: 0.38, ease: 'power1.in' }, 3.42);
  tl.to('#liquid', { attr: { y: -86, height: 216 }, duration: 0.5, ease: 'none' }, 3.5);
  // Grow the surface by its radii: no transform origin to get wrong inside the scaled dabara group.
  tl.fromTo('#dabara-coffee', { opacity: 0, attr: { rx: 26, ry: 3.2 } }, { opacity: 1, attr: { rx: 104, ry: 16 }, duration: 0.4 }, 3.68);
  tl.fromTo('.bubble', { scale: 0 }, { scale: 1, duration: 0.22, stagger: 0.01, ease: 'back.out(2)' }, 3.74);
  tl.to('#froth-cap', { opacity: 0.9, duration: 0.2 }, 3.88);
  tl.to('#steam', { opacity: 1, duration: 0.2 }, 3.85);
  tl.to('#steam', { y: -16, duration: 0.3 }, 3.85);
  tl.to({}, { duration: 0.0001 }, 4);
  return tl;
}

/** Show the finished pour, for reduced motion and when scrubbing is unavailable. */
export function settlePull(gsap) {
  const tl = buildTimeline(gsap);
  tl.progress(1);
  document.querySelectorAll('#pull-steps li').forEach((li) => li.classList.add('is-active'));
}

let activeTimeline = null;

export function initPull({ gsap, ScrollTrigger }) {
  const section = document.getElementById('pull');
  const steps = [...document.querySelectorAll('#pull-steps li')];
  const bar = document.getElementById('pull-progress-bar');
  const readout = document.getElementById('stage-readout');
  const tl = buildTimeline(gsap);
  activeTimeline = tl;
  // The readout drifts up a little over the whole pour: the one piece of parallax in the scene.
  tl.fromTo(readout, { y: 0 }, { y: -36, duration: 4, ease: 'none' }, 0);
  section.classList.add('is-scrub');
  let current = -1;
  const setStep = (index) => {
    if (index === current) return;
    current = index;
    readout.style.setProperty('--step', String(index));
    steps.forEach((li, i) => {
      li.classList.toggle('is-active', i === index);
      if (i === index) li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    });
  };
  setStep(0);
  const trigger = ScrollTrigger.create({
    trigger: section,
    start: 'top top',
    end: () => `+=${Math.round(window.innerHeight * (window.innerWidth < 860 ? 2.6 : 3.4))}`,
    pin: true,
    // Lenis already eases the wheel, so the scene follows it almost directly. Touch has no Lenis, so it gets a short scrub.
    scrub: window.matchMedia('(pointer: coarse)').matches ? 0.5 : 0.12,
    invalidateOnRefresh: true,
    animation: tl,
    onUpdate: (self) => {
      setStep(Math.min(3, Math.floor(self.progress * 3.999)));
      bar.style.transform = `scaleX(${self.progress.toFixed(4)})`;
    },
  });
  return () => {
    trigger.kill();
    tl.kill();
  };
}

/**
 * Swaps the drawn scene for the real-time 3D one when the browser can do WebGL. The 3D code (about 570 KB of three.js
 * and the scene) is only fetched when the section is within 700px of the screen, and the render loop runs only while it
 * is on screen. Anything that goes wrong (no WebGL, a failed load, a lost context) leaves the SVG scene showing.
 * The scene reads the same scrubbed progress as the steps: the timeline's own.
 */
/** True when this browser can make a WebGL context. Asked first, so a browser without one logs nothing. */
function hasWebGL() {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return Boolean(gl);
  } catch {
    return false;
  }
}

export function initPull3D() {
  const section = document.getElementById('pull');
  const host = section?.querySelector('.pull-stage');
  if (!section || !host || !activeTimeline || !('IntersectionObserver' in window)) return;
  section.dataset.scene = 'svg';
  let scene = null;
  let loading = false;
  let visible = false;
  const show = (on) => {
    section.classList.toggle('has-3d', on);
    section.dataset.scene = on ? '3d' : 'svg';
  };
  const sync = () => {
    if (!scene) return;
    if (visible) scene.start();
    else scene.stop();
  };
  const load = async () => {
    if (scene || loading) return;
    loading = true;
    if (!hasWebGL()) {
      near.disconnect();
      return;
    }
    try {
      const { createPullScene } = await import('./pull3d.js');
      scene = createPullScene({ host, getProgress: () => activeTimeline.progress() });
      scene.onLost(() => {
        scene.stop();
        show(false);
      });
      scene.onRestored(() => {
        show(true);
        sync();
      });
      show(true);
      sync();
    } catch {
      loading = false;
      near.disconnect(); // do not try again: the drawn scene stays
    }
  };
  const near = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && load(), { rootMargin: '700px 0px' });
  near.observe(section);
  new IntersectionObserver(
    (entries) => {
      visible = entries.some((e) => e.isIntersecting);
      sync();
    },
    { rootMargin: '80px 0px' },
  ).observe(section);
}
