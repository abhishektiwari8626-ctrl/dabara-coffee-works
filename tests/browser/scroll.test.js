import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createStack } from '../harness/index.js';
import { findBrowser, launchBrowser } from '../harness/browser.js';
import { APP_DIR } from '../helpers.js';

// Scrolling: the native scrollbar is gone, every other way of scrolling still works, and the motion stays light.
// Set REQUIRE_BROWSER=1 to make a missing browser a failure instead of a skip.
const hasBrowser = Boolean(findBrowser());
if (!hasBrowser && process.env.REQUIRE_BROWSER === '1') throw new Error('REQUIRE_BROWSER=1 but no browser was found');
const opts = { skip: hasBrowser ? false : 'no Chrome, Edge or Chromium found (set CHROME_PATH)' };

let stack;
let browser;
before(async () => {
  if (!hasBrowser) return;
  stack = await createStack({ appDir: APP_DIR, profile: 'B' });
  await stack.start();
  // Headless browsers hide scrollbars by default; keep them so a visible bar would actually show up here.
  browser = await launchBrowser({ ignoreDefaultArgs: ['--hide-scrollbars'] });
});
after(async () => {
  await browser?.close();
  await stack?.stop();
});

const skipIntro = (context) => context.addInitScript(() => sessionStorage.setItem('dabara:intro', '1'));
async function open(viewport = { width: 1440, height: 900 }, extra = {}) {
  const context = await browser.newContext({ viewport, ...extra });
  await skipIntro(context);
  const page = await context.newPage();
  await page.goto(`${stack.baseUrl}/`);
  await page.waitForFunction(() => document.getElementById('pull').classList.contains('is-scrub') || matchMedia('(prefers-reduced-motion: reduce)').matches);
  return { context, page };
}
const settle = async (page) => {
  // Wait until the scroll position has stopped moving (Lenis keeps easing for a moment after the input, and the browser
  // can stall for half a second the first time it draws something new).
  await page.waitForTimeout(250);
  let last = -1;
  let still = 0;
  for (let i = 0; i < 80; i++) {
    const y = await page.evaluate(() => scrollY);
    still = Math.abs(y - last) < 0.5 ? still + 1 : 0;
    if (still >= 8) return Math.round(y);
    last = y;
    await page.waitForTimeout(100);
  }
  return Math.round(last);
};

test('no native scrollbar on the page or on the drawer and sheet, and opening them shifts nothing', opts, async () => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const { context, page } = await open(viewport);
    const m = await page.evaluate(() => {
      const w = () => ({ inner: innerWidth, client: document.documentElement.clientWidth, main: document.getElementById('main').getBoundingClientRect().width });
      const style = (el, pseudo) => getComputedStyle(el, pseudo);
      return {
        before: w(),
        scrollbarWidth: style(document.documentElement).scrollbarWidth,
        webkit: style(document.documentElement, '::-webkit-scrollbar').display,
        body: style(document.body).scrollbarWidth,
        drawer: style(document.getElementById('cart-body')).scrollbarWidth,
        sheet: style(document.getElementById('sheet')).scrollbarWidth,
        canScroll: document.documentElement.scrollHeight > innerHeight * 3,
      };
    });
    assert.equal(m.scrollbarWidth, 'none', `${viewport.width}px: the page hides its scrollbar`);
    assert.equal(m.webkit, 'none', `${viewport.width}px: and the WebKit/Blink one`);
    assert.equal(m.body, 'none');
    assert.equal(m.drawer, 'none', 'the cart drawer scroller');
    assert.equal(m.sheet, 'none', 'the product sheet scroller');
    assert.ok(m.canScroll, 'the page is still long enough to scroll');
    // With scrollbars switched on in the browser, a visible bar would take width off the layout viewport.
    assert.equal(m.before.client, m.before.inner, `${viewport.width}px: the layout viewport is the full window width`);
    // Opening the drawer locks the page scroll; the layout must not change width when it does.
    await page.click('#cart-toggle');
    await page.waitForSelector('#cart-drawer:not([hidden])');
    const during = await page.evaluate(() => ({ client: document.documentElement.clientWidth, main: document.getElementById('main').getBoundingClientRect().width }));
    assert.equal(during.client, m.before.client, 'opening the drawer does not change the page width');
    assert.equal(during.main, m.before.main, 'nor the width of the content');
    await context.close();
  }
});

test('the page still scrolls by wheel, keyboard and focus, and Home and End go all the way', opts, async () => {
  const { context, page } = await open();
  const max = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  const y = () => page.evaluate(() => Math.round(scrollY));
  await page.mouse.move(720, 450);
  await page.mouse.wheel(0, 600);
  assert.ok((await settle(page)) > 300, 'the wheel scrolls');
  await page.mouse.wheel(0, -2000);
  assert.ok((await settle(page)) <= 2, 'and scrolls back to the top');

  await page.keyboard.press('Space');
  const afterSpace = await settle(page);
  assert.ok(afterSpace > 500 && afterSpace < 1000, `Space moves about a page (${afterSpace})`);
  await page.keyboard.press('Shift+Space');
  assert.ok((await settle(page)) < 50, 'Shift+Space moves back');
  await page.keyboard.press('PageDown');
  const afterPgDn = await settle(page);
  assert.ok(afterPgDn > 500, `PageDown scrolls (${afterPgDn})`);
  await page.keyboard.press('PageUp');
  assert.ok((await settle(page)) < 50, 'PageUp scrolls back');
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(400);
  assert.ok((await y()) > 0, 'the arrow key scrolls (native)');
  // waitForFunction throws on timeout, so reaching the target is the assertion.
  await page.keyboard.press('End');
  await page.waitForFunction((m) => Math.abs(scrollY - m) <= 2, max, { timeout: 15000 });
  await page.keyboard.press('Home');
  await page.waitForFunction(() => scrollY <= 2, null, { timeout: 15000 });
  await page.waitForTimeout(2000); // the glide's long tail

  // Focus something far down the page: the browser scrolls it into view by itself.
  await page.evaluate(() => document.querySelector('.site-footer a').focus());
  await page.waitForTimeout(400);
  const visible = await page.evaluate(() => {
    const r = document.activeElement.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight;
  });
  assert.ok(visible, 'focusing a link in the footer brings it on screen');
  await context.close();
});

test('keys keep their normal job while a field or panel has focus', opts, async () => {
  const { context, page } = await open();
  await page.focus('.tile .btn');
  await page.keyboard.press('Space'); // activates the button: adds to the cart, does not scroll the page
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => document.getElementById('cart-count').textContent), '1', 'Space on a focused button presses it');
  await context.close();
});

test('the position line follows the page and is hidden from assistive technology', opts, async () => {
  const { context, page } = await open();
  const line = await page.evaluate(() => {
    const el = document.getElementById('scroll-line');
    const r = el.getBoundingClientRect();
    return { hidden: el.getAttribute('aria-hidden'), pointer: getComputedStyle(el).pointerEvents, width: r.width, height: r.height, vh: innerHeight, scale: () => 0 };
  });
  assert.equal(line.hidden, 'true');
  assert.equal(line.pointer, 'none', 'it never takes a click');
  assert.ok(line.width <= 4 && line.height === line.vh, 'thin and full height');
  const scale = () => page.evaluate(() => Number(/scaleY\(([\d.]+)\)/.exec(document.querySelector('#scroll-line span').style.transform)?.[1] ?? 0));
  assert.ok((await scale()) < 0.01, 'empty at the top');
  await page.keyboard.press('End');
  await settle(page);
  await page.waitForTimeout(200);
  assert.ok((await scale()) > 0.99, 'full at the bottom');
  await context.close();
});

test('a link in the navigation glides to its section and lands under the header', opts, async () => {
  const { context, page } = await open();
  await page.click('.site-nav a[href="#shelf"]');
  await settle(page);
  await page.waitForTimeout(300);
  const m = await page.evaluate(() => ({ top: document.getElementById('shelf').getBoundingClientRect().top, header: document.getElementById('site-header').offsetHeight, hash: location.hash }));
  assert.equal(m.hash, '#shelf');
  assert.ok(Math.abs(m.top - m.header) < 30, `the shelf starts just under the header (top ${Math.round(m.top)}, header ${m.header})`);
  await page.click('.site-nav a[href="#pull"]');
  await settle(page);
  await page.waitForTimeout(300);
  const pull = await page.evaluate(() => ({ progress: (() => { const s = document.getElementById('pull'); const w = s.parentElement.classList.contains('pin-spacer') ? s.parentElement : s; const top = w.getBoundingClientRect().top + scrollY; return (scrollY - top) / (w.offsetHeight - innerHeight); })() }));
  assert.ok(Math.abs(pull.progress) < 0.03, `the pull scene opens at its first step, not partway (progress ${pull.progress.toFixed(3)})`);
  await context.close();
});

test('reduced motion: native scrolling only, nothing scrubbed, scrollbar still hidden', opts, async () => {
  const { context, page } = await open({ width: 1440, height: 900 }, { reducedMotion: 'reduce' });
  const m = await page.evaluate(() => ({
    lenis: document.documentElement.classList.contains('lenis'),
    scrub: document.getElementById('pull').classList.contains('is-scrub'),
    spacer: document.getElementById('pull').parentElement.classList.contains('pin-spacer'),
    bar: getComputedStyle(document.documentElement).scrollbarWidth,
    covers: document.querySelectorAll('.tile-cover').length,
    words: document.querySelectorAll('.story-statement .sw').length,
    letterY: getComputedStyle(document.querySelector('.hero-letters .ch')).transform,
  }));
  assert.equal(m.lenis, false, 'no smooth-scroll layer');
  assert.equal(m.scrub, false, 'the pull is not scrubbed');
  assert.equal(m.spacer, false, 'and not pinned');
  assert.equal(m.bar, 'none');
  assert.equal(m.covers, 0, 'the shelf art is shown as it is, nothing covers it');
  assert.equal(m.words, 0, 'the story statement is left as plain text');
  assert.equal(m.letterY, 'none', 'the hero word does not move with scroll');
  // The first key press can be dropped while a busy machine is still settling the page, so press again until it lands.
  for (let attempt = 0; attempt < 4 && !((await page.evaluate(() => scrollY)) > 300); attempt += 1) {
    await page.keyboard.press('PageDown');
    await page.waitForTimeout(700);
  }
  assert.ok((await page.evaluate(() => scrollY)) > 300, 'PageDown scrolls natively');
  await context.close();
});

test('the pull: heading letters are not tight, and the top of the scene carries the step readout', opts, async () => {
  const { context, page } = await open();
  const t = await page.evaluate(() => { const cs = getComputedStyle(document.querySelector('.pull-title')); return { spacing: parseFloat(cs.letterSpacing) || 0, size: parseFloat(cs.fontSize) }; });
  assert.ok(t.spacing >= t.size * 0.02, `the heading is tracked open, at least 0.02em (${t.spacing.toFixed(2)}px at ${t.size}px)`);
  for (const [p, word, num] of [[0.08, 'Twelve minutes', '01'], [0.4, 'Coarse sand', '02'], [0.62, 'Twenty minutes', '03'], [0.95, 'Arm', '04']]) {
    await page.evaluate((p) => {
      const el = document.getElementById('pull');
      const w = el.parentElement.classList.contains('pin-spacer') ? el.parentElement : el;
      window.scrollTo(0, w.getBoundingClientRect().top + scrollY + (w.offsetHeight - innerHeight) * p);
    }, p);
    await page.waitForTimeout(1300);
    const m = await page.evaluate(() => {
      const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height }; };
      const ro = document.getElementById('stage-readout');
      const lis = [...ro.querySelectorAll('.stage-roll')].map((roll) => {
        const rr = roll.getBoundingClientRect();
        return [...roll.querySelectorAll('li')].filter((li) => { const r = li.getBoundingClientRect(); return r.top >= rr.top - 2 && r.bottom <= rr.bottom + 2; }).map((li) => li.textContent);
      });
      return { ro: box(ro), scene: box(document.getElementById('pull-scene')), header: document.getElementById('site-header').getBoundingClientRect().bottom, vh: innerHeight, shown: lis, hidden: ro.getAttribute('aria-hidden') };
    });
    assert.equal(m.hidden, 'true');
    assert.equal(m.shown[0].length, 1, `p=${p}: exactly one numeral is in view`);
    assert.equal(m.shown[0][0], num);
    assert.ok(m.shown[1][0].startsWith(word), `p=${p}: the fact line matches the step (${m.shown[1][0]})`);
    const free = m.vh - m.header;
    assert.ok(m.ro.top - m.header < free * 0.3, `p=${p}: the readout sits in the upper part of the scene`);
    assert.ok(m.ro.bottom <= m.scene.top + m.scene.h * 0.35, `p=${p}: and clears the scene below it`);
  }
  await context.close();
});

test('scrolling the whole page costs no long main-thread work from our scripts', opts, async () => {
  const { context, page } = await open();
  await page.mouse.move(720, 450);
  const run = async () => {
    let g = 0;
    while (g++ < 500) {
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(20);
      if ((await page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY)) < 3) break;
    }
    await page.waitForTimeout(400);
    for (let i = 0; i < 60; i++) {
      await page.mouse.wheel(0, -500);
      await page.waitForTimeout(14);
    }
    await page.waitForTimeout(600);
  };
  await run(); // warm-up: the browser compiles its raster shaders on first use, which is not our code
  await page.evaluate(() => {
    window.__long = [];
    window.__scripts = [];
    new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(e.duration))).observe({ type: 'longtask' });
    try {
      new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__scripts.push(e.scripts.reduce((a, s) => a + s.duration, 0)))).observe({ type: 'long-animation-frame' });
    } catch {
      /* not supported: the long task list still applies */
    }
  });
  await run();
  const r = await page.evaluate(() => ({ long: window.__long, scripts: window.__scripts }));
  assert.equal(r.long.filter((d) => d > 50).length, 0, `no main-thread task over 50 ms (${r.long.join(', ')})`);
  assert.equal(r.scripts.filter((d) => d > 33).length, 0, `no frame spends over 33 ms in our scripts (${r.scripts.join(', ')})`);
  await context.close();
});

test('the pinned pull tracks the scroll exactly: no jump where it pins or lets go, going down or up', opts, async () => {
  const { context, page } = await open();
  const { start, end } = await page.evaluate(() => {
    const t = ScrollTrigger.getAll().find((x) => x.pin);
    return { start: t.start, end: t.end };
  });
  assert.ok(end - start > 2000, `the scene is pinned over a long stretch (${Math.round(end - start)}px)`);
  await page.evaluate(() => {
    const pull = document.getElementById('pull');
    window.__samples = [];
    const tick = () => {
      window.__samples.push([scrollY, pull.getBoundingClientRect().top]);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.evaluate((y) => window.scrollTo(0, y), start - 500);
  await page.waitForTimeout(500);
  await page.mouse.move(720, 450);
  for (let i = 0; i < Math.ceil((end - start + 1000) / 100); i++) {
    await page.mouse.wheel(0, 100);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(700);
  for (let i = 0; i < Math.ceil((end - start + 1000) / 100); i++) {
    await page.mouse.wheel(0, -100);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(700);
  const samples = await page.evaluate(() => window.__samples);
  // Where the scene must be for a given scroll position: it moves with the page, holds still at the top of the screen
  // while pinned, then moves with the page again.
  const expected = (y) => (y <= start ? start - y : y >= end ? end - y : 0);
  let worst = 0;
  let pinned = 0;
  for (const [y, top] of samples) {
    worst = Math.max(worst, Math.abs(top - expected(y)));
    if (y > start + 5 && y < end - 5) pinned++;
  }
  assert.ok(samples.length > 200, `enough frames were sampled (${samples.length})`);
  assert.ok(pinned > 50, `many of them were inside the pinned stretch (${pinned})`);
  assert.ok(worst <= 1.5, `the scene is never more than 1.5px from where the scroll position puts it (worst ${worst.toFixed(2)}px)`);
  await context.close();
});

test('the story statement is still one readable heading, and its words darken as you read down it', opts, async () => {
  const { context, page } = await open();
  const read = () =>
    page.evaluate(() => {
      const h = document.getElementById('story-title');
      const words = [...h.querySelectorAll('.sw')].map((w) => getComputedStyle(w).color);
      return { text: h.textContent, count: words.length, first: words[0], last: words[words.length - 1] };
    });
  const before = await read();
  assert.equal(before.text, 'Eighty parts coffee, twenty parts chicory, and one very patient filter.', 'the words are unchanged');
  assert.ok(before.count >= 10, 'each word is wrapped');
  assert.equal(before.first, before.last, 'all words start in the same muted ink');
  await page.evaluate(() => {
    const h = document.getElementById('story-title');
    window.scrollTo(0, h.getBoundingClientRect().bottom + scrollY - innerHeight * 0.4);
  });
  await page.waitForTimeout(1200);
  const after = await read();
  assert.notEqual(after.first, before.first, 'the first word has darkened');
  assert.equal(after.first, after.last, 'and by the end of the read all of them have');
  await context.close();
});

test('the shelf art is uncovered as its tile arrives, and fully visible once it is on screen', opts, async () => {
  const { context, page } = await open();
  const state = () =>
    page.evaluate(() => [...document.querySelectorAll('.tile')].map((t) => ({ id: t.dataset.id, cover: Number(/matrix\(1, 0, 0, ([\d.e-]+)/.exec(getComputedStyle(t.querySelector('.tile-cover')).transform)?.[1] ?? 1), top: t.getBoundingClientRect().top, vh: innerHeight })));
  const lower = await state();
  assert.ok(lower.every((t) => t.cover > 0.99), 'tiles below the fold are covered');
  await page.evaluate(() => window.scrollTo(0, document.getElementById('shelf-grid').getBoundingClientRect().top + scrollY - 100));
  await page.waitForTimeout(1200);
  const here = await state();
  const first = here[0];
  assert.ok(first.cover < 0.01, `the first tile is uncovered once it is in view (${first.cover})`);
  assert.ok(here.some((t) => t.cover > 0.99), 'a tile further down is still covered');
  await context.close();
});

test('Tab during a glide stops the glide, so the browser can bring the focused control into view', opts, async () => {
  const { context, page } = await open();
  await page.keyboard.press('End');
  await page.waitForFunction(() => scrollY > 1500, null, { timeout: 10000 }); // well under way
  await page.keyboard.press('Tab');
  await page.waitForTimeout(2500);
  const m = await page.evaluate(() => {
    const el = document.activeElement;
    const r = el.getBoundingClientRect();
    return { tag: el.className || el.tagName, onScreen: r.bottom > 0 && r.top < innerHeight, y: Math.round(scrollY), max: document.documentElement.scrollHeight - innerHeight };
  });
  assert.ok(m.onScreen, `the focused control (${m.tag}) is on screen after Tab (page at ${m.y} of ${m.max})`);
  await context.close();
});
