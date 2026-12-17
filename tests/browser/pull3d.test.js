import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createStack } from '../harness/index.js';
import { findBrowser, launchBrowser } from '../harness/browser.js';
import { APP_DIR } from '../helpers.js';

// The pull scene in 3D: it appears when the section is near, the drawn scene stays as the fallback, and nothing leaves
// the origin. Set REQUIRE_BROWSER=1 to make a missing browser a failure instead of a skip.
const hasBrowser = Boolean(findBrowser());
if (!hasBrowser && process.env.REQUIRE_BROWSER === '1') throw new Error('REQUIRE_BROWSER=1 but no browser was found');
const opts = { skip: hasBrowser ? false : 'no Chrome, Edge or Chromium found (set CHROME_PATH)' };

let stack;
let browser;
before(async () => {
  if (!hasBrowser) return;
  stack = await createStack({ appDir: APP_DIR, profile: 'B' });
  await stack.start();
  browser = await launchBrowser();
});
after(async () => {
  await browser?.close();
  await stack?.stop();
});

async function open(extra = {}, init) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...extra });
  await context.addInitScript(() => sessionStorage.setItem('dabara:intro', '1'));
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  const problems = [];
  const requests = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
  page.on('request', (r) => requests.push(r.url()));
  await page.goto(`${stack.baseUrl}/`);
  await page.waitForFunction(() => document.getElementById('pull').classList.contains('is-scrub') || matchMedia('(prefers-reduced-motion: reduce)').matches);
  return { context, page, problems, requests };
}
const goToPull = (page) =>
  page.evaluate(() => {
    const t = ScrollTrigger.getAll().find((x) => x.pin);
    window.scrollTo(0, t.start + (t.end - t.start) * 0.9);
  });

test('the 3D scene arrives once the pull is near, fills the stage, and the drawn scene keeps its box', opts, async () => {
  const { context, page, problems, requests } = await open();
  const before = await page.evaluate(() => { const r = document.getElementById('pull-scene').getBoundingClientRect(); return [r.width, r.height]; });

  await goToPull(page);
  await page.waitForFunction(() => document.getElementById('pull').dataset.scene === '3d', null, { timeout: 15000 });
  await page.waitForFunction(() => document.querySelector('#pull-steps li.is-active h3')?.textContent === 'Pull', null, { timeout: 10000 });
  const m = await page.evaluate(() => {
    const c = document.querySelector('canvas.pull-canvas');
    const stage = document.querySelector('.pull-stage').getBoundingClientRect();
    const svg = document.getElementById('pull-scene');
    const r = svg.getBoundingClientRect();
    const cr = c.getBoundingClientRect();
    return {
      hidden: c.getAttribute('aria-hidden'),
      pointer: getComputedStyle(c).pointerEvents,
      stage: [stage.width, stage.height],
      canvas: [cr.width, cr.height],
      pixels: [c.width, c.height],
      svg: [r.width, r.height],
      svgVisibility: getComputedStyle(svg).visibility,
      steps: document.querySelectorAll('#pull-steps li').length,
      activeStep: document.querySelector('#pull-steps li.is-active h3')?.textContent,
      numeral: document.getElementById('stage-readout').getAttribute('aria-hidden'),
      focusable: c.tabIndex,
    };
  });
  assert.equal(m.hidden, 'true', 'the canvas is decorative');
  assert.equal(m.pointer, 'none');
  assert.ok(Math.abs(m.canvas[0] - m.stage[0]) < 1 && Math.abs(m.canvas[1] - m.stage[1]) < 1, 'it fills the stage');
  assert.ok(m.pixels[0] <= m.canvas[0] * 2 + 1 && m.pixels[0] >= m.canvas[0], `the pixel ratio is capped at 2 (${m.pixels[0]} for ${m.canvas[0]})`);
  assert.equal(m.svgVisibility, 'hidden', 'the drawn scene is hidden');
  assert.ok(Math.abs(m.svg[0] - before[0]) < 1 && Math.abs(m.svg[1] - before[1]) < 1, 'but still holds its box, so nothing moves');
  assert.equal(m.steps, 4, 'the four steps are still the list a screen reader gets');
  assert.equal(m.activeStep, 'Pull');
  assert.equal(m.numeral, 'true');
  assert.ok(requests.some((u) => u.endsWith('/vendor/three/three.bundle.js')), 'the vendored three.js was fetched');
  assert.ok(requests.every((u) => u.startsWith(stack.baseUrl) || u.startsWith('data:') || u.startsWith('blob:')), 'every request is to our own origin');
  assert.deepEqual(problems, [], 'no console errors');
  await context.close();
});

test('losing the WebGL context brings the drawn scene back, and a restored one takes over again', opts, async () => {
  const { context, page, problems } = await open();
  await goToPull(page);
  await page.waitForFunction(() => document.getElementById('pull').dataset.scene === '3d', null, { timeout: 15000 });
  await page.evaluate(() => {
    const gl = document.querySelector('canvas.pull-canvas').getContext('webgl2') || document.querySelector('canvas.pull-canvas').getContext('webgl');
    window.__lose = gl.getExtension('WEBGL_lose_context');
    window.__lose.loseContext();
  });
  await page.waitForFunction(() => document.getElementById('pull').dataset.scene === 'svg', null, { timeout: 5000 });
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('pull-scene')).visibility), 'visible', 'the drawn scene shows again');
  await page.evaluate(() => window.__lose.restoreContext());
  await page.waitForFunction(() => document.getElementById('pull').dataset.scene === '3d', null, { timeout: 5000 });
  assert.deepEqual(problems, [], 'no console errors');
  await context.close();
});

test('without WebGL the drawn scene stays, no canvas is added and nothing is logged', opts, async () => {
  const { context, page, problems } = await open({}, () => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      return /webgl/i.test(type) ? null : real.call(this, type, ...rest);
    };
  });
  await goToPull(page);
  await page.waitForTimeout(2500);
  const m = await page.evaluate(() => ({
    scene: document.getElementById('pull').dataset.scene,
    canvases: document.querySelectorAll('canvas.pull-canvas').length,
    visibility: getComputedStyle(document.getElementById('pull-scene')).visibility,
  }));
  assert.equal(m.scene, 'svg');
  assert.equal(m.canvases, 0);
  assert.equal(m.visibility, 'visible');
  assert.deepEqual(problems, [], 'a missing WebGL is not an error');
  await context.close();
});

test('reduced motion: the drawn, finished scene and no 3D code at all', opts, async () => {
  const { context, page, requests, problems } = await open({ reducedMotion: 'reduce' });
  await page.evaluate(() => document.getElementById('pull').scrollIntoView());
  await page.waitForTimeout(1500);
  const m = await page.evaluate(() => ({
    scene: document.getElementById('pull').dataset.scene ?? null,
    canvases: document.querySelectorAll('canvas.pull-canvas').length,
    visibility: getComputedStyle(document.getElementById('pull-scene')).visibility,
  }));
  assert.equal(m.scene, null);
  assert.equal(m.canvases, 0);
  assert.equal(m.visibility, 'visible');
  assert.ok(!requests.some((u) => u.includes('/vendor/three/')), 'three.js is never fetched');
  assert.deepEqual(problems, []);
  await context.close();
});
