import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import jsQR from 'jsqr';
import { createStack } from '../harness/index.js';
import { findBrowser, launchBrowser } from '../harness/browser.js';
import { APP_DIR } from '../helpers.js';

// Layout, motion geometry and keyboard-focus checks that need a real browser.
// Set REQUIRE_BROWSER=1 to make a missing browser a failure instead of a skip.
const hasBrowser = Boolean(findBrowser());
if (!hasBrowser && process.env.REQUIRE_BROWSER === '1') throw new Error('REQUIRE_BROWSER=1 but no browser was found');
const opts = { skip: hasBrowser ? false : 'no Chrome, Edge or Chromium found (set CHROME_PATH)' };

let stack;
let browser;
const newId = (p = 'dab') => `${p}-${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
const waitForBill = (page) => page.waitForSelector('#chit[data-ready="1"][data-view="pay"]');

before(async () => {
  if (!hasBrowser) return;
  stack = await createStack({ appDir: APP_DIR, profile: 'A' });
  await stack.start();
  browser = await launchBrowser();
});
after(async () => {
  await browser?.close();
  await stack?.stop();
});

async function createOrder(base = stack.baseUrl, items = [{ id: 'starter-kit', qty: 1 }, { id: 'everyday-250', qty: 1 }], amountMinor = 149900 + 34900) {
  const body = { correlationId: newId(), customerEmail: `rcpt-${Math.random().toString(16).slice(2, 8)}@receipts.test`, amountMinor, currency: 'INR', items };
  const res = await fetch(`${base}/api/orders`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(res.status, 201);
  return { body, created: await res.json() };
}

const skipIntro = (context) => context.addInitScript(() => sessionStorage.setItem('dabara:intro', '1'));

// ---- colour maths (WCAG 2.x relative luminance) ----
const channel = (v) => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** In-page helper source: parse a CSS colour and find what is painted behind an element. */
const PAGE_COLOUR_HELPERS = `
  window.__parse = (css) => {
    const m = css.match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const p = m[1].split(/[,\\s/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  window.__behind = (el) => {
    // Layers from the element's parent upwards; the first opaque one ends the search.
    const layers = [];
    for (let n = el.parentElement; n; n = n.parentElement) {
      const c = window.__parse(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0) layers.push(c);
      if (c && c.a >= 1) break;
    }
    let base = { r: 255, g: 255, b: 255 };
    for (const c of layers.reverse()) base = { r: c.r * c.a + base.r * (1 - c.a), g: c.g * c.a + base.g * (1 - c.a), b: c.b * c.a + base.b * (1 - c.a) };
    return [base.r, base.g, base.b];
  };
`;

/** What the focus ring of the currently focused element looks like, and what it is drawn against. */
const readFocusRing = () => {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const cs = getComputedStyle(el);
  const ring = window.__parse(cs.outlineColor);
  const label = (el.getAttribute('aria-label') || el.textContent || el.id || el.className || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
  return {
    tag: el.tagName.toLowerCase(),
    label,
    where: el.closest('footer.site-footer') ? 'footer' : el.closest('#cart-drawer') ? 'drawer' : el.closest('#sheet') ? 'sheet' : el.closest('#pull') ? 'pull' : el.closest('.success') ? 'success' : el.closest('header') ? 'header' : 'page',
    focusVisible: el.matches(':focus-visible'),
    style: cs.outlineStyle,
    width: parseFloat(cs.outlineWidth),
    ring: ring ? [ring.r, ring.g, ring.b] : null,
    ringAlpha: ring?.a ?? 0,
    behind: window.__behind(el),
  };
};

async function walkFocus(page, { max = 90, stopWhen } = {}) {
  await page.evaluate(PAGE_COLOUR_HELPERS);
  const seen = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(30);
    const stop = await page.evaluate(readFocusRing);
    if (!stop) break;
    seen.push(stop);
    if (stopWhen?.(stop, seen)) break;
  }
  return seen;
}

function assertRings(stops, context) {
  assert.ok(stops.length > 0, `${context}: no tab stops were visited`);
  for (const s of stops) {
    const at = `${context}: ${s.tag} "${s.label}" (${s.where})`;
    assert.equal(s.focusVisible, true, `${at} should match :focus-visible after a Tab`);
    assert.notEqual(s.style, 'none', `${at} has no outline`);
    assert.ok(s.width >= 2, `${at} outline is ${s.width}px`);
    assert.equal(s.ringAlpha, 1, `${at} ring is not opaque`);
    const ratio = contrast(s.ring, s.behind);
    assert.ok(ratio >= 3, `${at} focus ring contrast is ${ratio.toFixed(2)}:1, needs 3:1 (ring ${s.ring}, surface ${s.behind.map(Math.round)})`);
  }
}

test('keyboard focus rings are at least 3:1 on every surface of the home page, including the footer', opts, async () => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    await skipIntro(context);
    const page = await context.newPage();
    await page.goto(`${stack.baseUrl}/`);
    await page.waitForTimeout(400);
    const stops = await walkFocus(page, { max: 120, stopWhen: (_s, all) => all.filter((x) => x.where === 'footer').length >= 4 });
    assertRings(stops, `home at ${viewport.width}px`);
    const places = new Set(stops.map((s) => s.where));
    for (const expected of ['header', 'page', 'footer']) assert.ok(places.has(expected), `the walk reached ${expected}`);
    await context.close();
  }
});

test('keyboard focus rings are at least 3:1 inside the cart drawer and the product sheet', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await skipIntro(context);
  const page = await context.newPage();
  await page.goto(`${stack.baseUrl}/`);
  await page.locator('.tile[data-id="estate-250"] [data-act="add"]').click();
  await page.locator('#cart-toggle').focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('#cart-drawer.is-open');
  const stops = await walkFocus(page, { max: 12 });
  assertRings(stops, 'cart drawer');
  assert.ok(stops.filter((s) => s.where === 'drawer').length >= 5, 'the walk stayed in the drawer and covered its controls');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#cart-drawer', { state: 'hidden' });

  await page.locator('.tile[data-id="peaberry-250"] .tile-title').click();
  await page.waitForSelector('#sheet:not([hidden])');
  assertRings(await walkFocus(page, { max: 6 }), 'product sheet');
  await context.close();
});

test('keyboard focus rings are at least 3:1 on the bill and on the green confirmation screen', opts, async () => {
  const { body } = await createOrder();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto(`${stack.baseUrl}/checkout/${body.correlationId}`);
  await waitForBill(page);
  assertRings(await walkFocus(page, { max: 7 }), 'bill');
  await page.locator('#simulate').click();
  await page.waitForSelector('#success.is-open');
  await page.waitForTimeout(300);
  await page.locator('.success a.btn').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  assertRings([await page.evaluate(readFocusRing)], 'confirmation');
  await context.close();
});

test('inactive pull steps keep AA contrast: numbers 4.5:1 and titles 4.5:1 on the dark panel', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await skipIntro(context);
  const page = await context.newPage();
  await page.goto(`${stack.baseUrl}/`);
  await page.waitForFunction(() => document.getElementById('pull').classList.contains('is-scrub'));
  await page.evaluate(PAGE_COLOUR_HELPERS);
  const rows = await page.evaluate(() => {
    const out = [];
    const bg = window.__parse(getComputedStyle(document.getElementById('pull')).backgroundColor);
    const effectiveOpacity = (el) => {
      let o = 1;
      for (let n = el; n && n.id !== 'pull'; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
      return o;
    };
    for (const li of document.querySelectorAll('#pull-steps li')) {
      for (const [kind, el] of [['number', li.querySelector('.step-num')], ['title', li.querySelector('h3')]]) {
        const c = window.__parse(getComputedStyle(el).color);
        const o = effectiveOpacity(el) * c.a;
        const mixed = [c.r * o + bg.r * (1 - o), c.g * o + bg.g * (1 - o), c.b * o + bg.b * (1 - o)];
        out.push({ step: li.dataset.step, kind, active: li.classList.contains('is-active'), mixed, bg: [bg.r, bg.g, bg.b] });
      }
    }
    return out;
  });
  assert.equal(rows.length, 8);
  for (const r of rows) {
    const ratio = contrast(r.mixed, r.bg);
    assert.ok(ratio >= 4.5, `step ${r.step} ${r.kind} (${r.active ? 'active' : 'inactive'}) is ${ratio.toFixed(2)}:1`);
  }
  const active = rows.filter((r) => r.active && r.kind === 'title')[0];
  const inactive = rows.filter((r) => !r.active && r.kind === 'title')[0];
  assert.ok(contrast(active.mixed, active.bg) > contrast(inactive.mixed, inactive.bg) + 1, 'the active step is still clearly the strongest');
  await context.close();
});

// ---- the pull ----

const centre = (r) => [r.x + r.width / 2, r.y + r.height / 2];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

async function scrubTo(page, progress) {
  await page.evaluate((p) => {
    // The pin spacer stays in the flow while the section itself is fixed, so measure the spacer.
    const el = document.getElementById('pull');
    const wrapper = el.parentElement.classList.contains('pin-spacer') ? el.parentElement : el;
    const top = wrapper.getBoundingClientRect().top + scrollY;
    const span = wrapper.offsetHeight - innerHeight;
    window.scrollTo(0, top + span * p);
  }, progress);
  await page.waitForTimeout(1300);
}

for (const [name, viewport, mobile] of [['desktop 1440', { width: 1440, height: 900 }, false], ['phone 390', { width: 390, height: 844 }, true]]) {
  test(`the pull on ${name}: drum, beans and coffee stay where they belong at every stage`, opts, async () => {
    const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
    await skipIntro(context);
    const page = await context.newPage();
    await page.goto(`${stack.baseUrl}/`);
    await page.waitForFunction(() => document.getElementById('pull').classList.contains('is-scrub'));
    const box = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }, sel);
    for (const p of [0.08, 0.2, 0.4, 0.62, 0.9, 0.99]) {
      await scrubTo(page, p);
      const svg = await box('#pull-scene');
      const drumRing = centre(await box('.scene-drum-outer'));
      // The drum, the beans and the outer ring share one centre while they are visible.
      if (p < 0.3) {
        assert.ok(dist(centre(await box('#drum')), drumRing) < 3, `p=${p}: the drum is concentric with its ring`);
        const bean = await box('#beans');
        assert.ok(dist(centre(bean), drumRing) < svg.width * 0.05, `p=${p}: the beans stay inside the drum`);
      }
      if (p >= 0.9) {
        const coffee = centre(await box('#dabara-coffee'));
        const rim = centre(await box('#dabara > ellipse'));
        assert.ok(Math.abs(coffee[0] - rim[0]) < 3, `p=${p}: the coffee surface is centred in the dabara (dx ${coffee[0] - rim[0]})`);
        assert.ok(Math.abs(coffee[1] - rim[1]) < svg.height * 0.03, `p=${p}: and sits on its rim (dy ${coffee[1] - rim[1]})`);
      }
      // Nothing visible may be painted outside the scene.
      const strays = await page.evaluate(() => {
        const svgBox = document.getElementById('pull-scene').getBoundingClientRect();
        const bad = [];
        // (the tumbler is left out: its clipped liquid rectangle makes its box taller than what is painted)
        for (const id of ['drum', 'beans', 'mill', 'pile', 'dabara-coffee', 'dabara', 'filter-top']) {
          const el = document.getElementById(id);
          if (Number(getComputedStyle(el).opacity) < 0.05) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0) continue;
          const pad = svgBox.width * 0.03;
          if (r.left < svgBox.left - pad || r.right > svgBox.right + pad || r.top < svgBox.top - pad || r.bottom > svgBox.bottom + pad) bad.push(id);
        }
        return bad;
      });
      assert.deepEqual(strays, [], `p=${p}: elements outside the scene`);
    }
    await context.close();
  });
}

test('on a phone the pinned pull fills the viewport: no dead band under the steps, title above the scene', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await skipIntro(context);
  const page = await context.newPage();
  await page.goto(`${stack.baseUrl}/`);
  await page.waitForFunction(() => document.getElementById('pull').classList.contains('is-scrub'));
  for (const p of [0.1, 0.5, 0.95]) {
    await scrubTo(page, p);
    const m = await page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const header = r('.site-header').bottom;
      const top = r('.pull-title').top;
      const bottom = document.querySelector('.pull-progress').getBoundingClientRect().bottom;
      return { header, top, bottom, vh: innerHeight, sceneTop: r('#pull-scene').top, titleBottom: r('.pull-title').bottom };
    });
    const free = m.vh - m.header;
    assert.ok(m.titleBottom <= m.sceneTop + 2, `p=${p}: the title sits above the scene`);
    assert.ok((m.bottom - m.top) / free >= 0.52, `p=${p}: the content fills at least 52% of the free height (${Math.round(((m.bottom - m.top) / free) * 100)}%)`);
    const above = m.top - m.header;
    const below = m.vh - m.bottom;
    assert.ok(Math.abs(above - below) / m.vh < 0.12, `p=${p}: free space is shared above (${Math.round(above)}px) and below (${Math.round(below)}px)`);
  }
  await context.close();
});

// ---- hero, footer, success heading ----

test('the hero arc never runs through text: it is only shown where there is room', opts, async () => {
  for (const [width, height, shown] of [[2560, 1300, true], [1440, 900, true], [1201, 800, true], [1200, 800, false], [1000, 900, false], [768, 1024, false], [390, 844, false]]) {
    const context = await browser.newContext({ viewport: { width, height } });
    await skipIntro(context);
    const page = await context.newPage();
    await page.goto(`${stack.baseUrl}/`);
    const display = await page.locator('.hero-arc').evaluate((el) => getComputedStyle(el).display);
    assert.equal(display !== 'none', shown, `hero arc at ${width}px`);
    if (shown) {
      // Walk along the drawn line and make sure it never enters the box of any text or button.
      const hits = await page.evaluate(() => {
        const path = document.getElementById('hero-arc-path');
        const m = path.getScreenCTM();
        const boxes = [...document.querySelectorAll('.hero-letters, .hero-lede, .hero-actions .btn, .hero-actions .text-link, .hero-facts dt, .hero-facts dd')].map((el) => {
          // The box of the text itself, not of the block that holds it.
          const range = document.createRange();
          range.selectNodeContents(el);
          const r = range.getBoundingClientRect();
          return { name: el.className || el.tagName, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
        });
        const len = path.getTotalLength();
        const bad = new Set();
        for (let i = 0; i <= 600; i++) {
          const p = path.getPointAtLength((len * i) / 600);
          const x = p.x * m.a + m.e;
          const y = p.y * m.d + m.f;
          for (const b of boxes) if (x > b.left && x < b.right && y > b.top && y < b.bottom) bad.add(b.name);
        }
        return [...bad];
      });
      assert.deepEqual(hits, [], `the arc crosses text at ${width}px`);
    }
    const wordFits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    assert.equal(wordFits, true, `hero word fits at ${width}px`);
    await context.close();
  }
});

test('the footer wordmark fills the content width without clipping or horizontal overflow', opts, async () => {
  for (const [width, height] of [[1440, 900], [768, 1024], [390, 844], [2560, 1300]]) {
    const context = await browser.newContext({ viewport: { width, height } });
    await skipIntro(context);
    const page = await context.newPage();
    await page.goto(`${stack.baseUrl}/`);
    const m = await page.evaluate(() => {
      const f = document.querySelector('.footer-word');
      const cs = getComputedStyle(f);
      const probe = document.createElement('span');
      probe.textContent = f.dataset.word;
      probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font-family:${cs.fontFamily};font-weight:${cs.fontWeight};font-size:${cs.fontSize};font-variation-settings:${cs.fontVariationSettings};letter-spacing:${cs.letterSpacing}`;
      document.body.append(probe);
      const textWidth = probe.getBoundingClientRect().width;
      probe.remove();
      return { box: f.clientWidth, scroll: f.scrollWidth, textWidth, page: document.documentElement.scrollWidth, vw: innerWidth };
    });
    assert.ok(m.scroll <= m.box + 1, `the word is not clipped at ${width}px`);
    assert.ok(m.textWidth / m.box >= 0.9 && m.textWidth / m.box <= 1.01, `the word spans ${Math.round((m.textWidth / m.box) * 100)}% of the width at ${width}px`);
    assert.ok(m.page <= m.vw, `no horizontal overflow at ${width}px`);
    await context.close();
  }
});

test('the success heading keeps its exact text and breaks into two clean lines at every width', opts, async () => {
  for (const [width, height] of [[2560, 1300], [1440, 900], [1024, 800], [768, 1024], [390, 844], [320, 640]]) {
    const { body } = await createOrder();
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.goto(`${stack.baseUrl}/checkout/${body.correlationId}`);
    await waitForBill(page);
    await page.locator('#simulate').click();
    await page.waitForSelector('#success.is-open');
    const m = await page.evaluate(() => {
      const h = document.getElementById('success-title');
      const lines = [...h.querySelectorAll('.t-line')].map((l) => { const r = l.getClientRects(); return { count: r.length, top: r[0].top, bottom: r[r.length - 1].bottom, right: r[r.length - 1].right }; });
      const sep = h.querySelector('.t-sep');
      return { fontPx: parseFloat(getComputedStyle(h).fontSize), text: h.textContent, inner: h.innerText, lines, sepSize: getComputedStyle(sep).fontSize, vw: innerWidth, scrollW: document.documentElement.scrollWidth, left: h.getBoundingClientRect().left };
    });
    assert.equal(m.text, 'Payment Confirmed · Receipt Sent!');
    assert.equal(m.inner.replace(/\s+/g, ' ').trim(), 'Payment Confirmed · Receipt Sent!');
    assert.equal(m.lines.length, 2);
    assert.equal(m.lines[0].count, 1, `"Payment Confirmed" is one line at ${width}px`);
    assert.equal(m.lines[1].count, 1, `"Receipt Sent!" is one line at ${width}px`);
    assert.ok(m.lines[1].top - m.lines[0].top >= m.fontPx * 0.8, `the second phrase starts the second line at ${width}px (${Math.round(m.lines[1].top - m.lines[0].top)}px below the first)`);
    assert.equal(m.sepSize, '0px', 'the middle dot is in the text but never painted at a line edge');
    assert.ok(m.lines[0].right <= m.vw, `the heading fits at ${width}px`);
    assert.ok(m.scrollW <= m.vw, `no horizontal overflow at ${width}px`);
    await context.close();
  }
});

// ---- checkout on a phone, and a shop that is not set up ----

test('on a phone the QR is on screen without scrolling, and a viewport-only screenshot decodes to the API upiUri', opts, async () => {
  const { body, created } = await createOrder();
  for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 740 }]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    await page.goto(`${stack.baseUrl}/checkout/${body.correlationId}`);
    await waitForBill(page);
    await page.waitForTimeout(500);
    const r = await page.locator('#qr-frame svg.qr-svg').evaluate((el) => { const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, vh: innerHeight, vw: innerWidth, scrollY }; });
    assert.equal(r.scrollY, 0);
    assert.ok(r.top >= 0 && r.bottom <= r.vh, `the whole QR (${Math.round(r.top)} to ${Math.round(r.bottom)}) is inside the ${r.vh}px viewport`);
    assert.ok(r.left >= 0 && r.right <= r.vw);
    const png = await page.screenshot(); // the viewport only, not the full page
    const decoder = await context.newPage();
    const raw = await decoder.evaluate(async (b64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const canvas = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const { data, width, height } = ctx.getImageData(0, 0, bmp.width, bmp.height);
      return { width, height, data: Array.from(data) };
    }, png.toString('base64'));
    const decoded = jsQR(Uint8ClampedArray.from(raw.data), raw.width, raw.height);
    assert.ok(decoded, `jsQR found the code in a ${viewport.width}x${viewport.height} viewport screenshot`);
    assert.equal(decoded.data, created.upiUri);
    await context.close();
  }
});

test('a shop with no payee shows calm copy and a disabled state, never env-var names, codes or a waiting pulse', { ...opts, skip: 'client VPA not provisioned yet' }, async () => {
  const bare = await createStack({ appDir: APP_DIR, profile: 'D' });
  await bare.start();
  try {
    const { body } = await createOrder(bare.baseUrl);
    for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      await page.goto(`${bare.baseUrl}/checkout/${body.correlationId}`);
      await page.waitForSelector('#chit[data-ready="1"][data-view="unavailable"]');
      const text = await page.locator('body').innerText();
      assert.match(text, /This shop has not finished setting up payments\. Please contact the store\./);
      assert.doesNotMatch(text, /Scan with any UPI app/);
      assert.doesNotMatch(text, /Waiting for (your )?payment/i);
      assert.doesNotMatch(text, /Not set up yet/);
      assert.doesNotMatch(text, /CLIENT_|AGENCY_|PAYMENT_SINK|AFTERDEV|SMTP|env|fetch failed|ECONN|ENOTFOUND|undefined|null/i);
      assert.equal(await page.locator('#qr-frame').count(), 0);
      assert.equal(await page.locator('#testmode').isVisible(), false, 'the simulate button is not offered');
      assert.equal(await page.locator('.pulse').isVisible(), false, 'nothing pulses as if waiting');
      assert.equal(await page.locator('#pay-unavailable button').isDisabled(), true);
      assert.equal(await page.locator('#open-upi').isVisible(), false);
      await context.close();
    }
    // The API still answers plainly if something calls confirm directly.
    const res = await fetch(`${bare.baseUrl}/api/checkout/${body.correlationId}/test-confirm`, { method: 'POST' });
    assert.equal(res.status, 503);
    const json = await res.json();
    assert.equal(json.receiptStatus, 'FAILED');
    assert.doesNotMatch(json.error, /CLIENT_|PAYMENT_SINK|SMTP|env/i);
  } finally {
    await bare.stop();
  }
});

test('opening a bill that is already paid, under reduced motion, goes straight to the green screen (the bill behind it is hidden on purpose)', opts, async () => {
  const { body } = await createOrder();
  assert.equal((await fetch(`${stack.baseUrl}/api/checkout/${body.correlationId}/test-confirm`, { method: 'POST' })).status, 200);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto(`${stack.baseUrl}/checkout/${body.correlationId}`);
  // `attached`, not the default `visible`: once the green screen covers it, the bill is deliberately hidden within 50 ms.
  await page.waitForSelector('#chit[data-ready="1"][data-view="paid"]', { state: 'attached' });
  await page.waitForSelector('#success.is-open');
  await page.waitForFunction(() => document.getElementById('main').hasAttribute('inert'));
  // Documented behaviour: once the green screen covers the bill, the bill is inert and not painted,
  // so the payee line is hidden here. Tests of the payee line must wait for data-view="pay" instead.
  assert.equal(await page.locator('#payee-vpa').isVisible(), false);
  assert.equal(await page.locator('#success').isVisible(), true);
  assert.equal((await page.locator('#success-title').textContent()), 'Payment Confirmed · Receipt Sent!');
  await context.close();
});
