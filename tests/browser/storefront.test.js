import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import jsQR from 'jsqr';
import { createStack } from '../harness/index.js';
import { findBrowser, launchBrowser } from '../harness/browser.js';
import { compareUpiUri } from '../harness/mini-oracle.js';
import { APP_DIR } from '../helpers.js';

// Browser tests drive a real Chromium-family browser that is already installed. Nothing is downloaded.
// Set REQUIRE_BROWSER=1 to make a missing browser a failure instead of a skip.
const hasBrowser = Boolean(findBrowser());
if (!hasBrowser && process.env.REQUIRE_BROWSER === '1') throw new Error('REQUIRE_BROWSER=1 but no browser was found');
const opts = { skip: hasBrowser ? false : 'no Chrome, Edge or Chromium found (set CHROME_PATH)' };

let stack;
let browser;
const newId = (p = 'dab') => `${p}-${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;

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

async function createOrder(items = [{ id: 'starter-kit', qty: 1 }, { id: 'everyday-250', qty: 1 }], amountMinor = 149900 + 34900) {
  const body = { correlationId: newId(), customerEmail: `rcpt-${Math.random().toString(16).slice(2, 8)}@receipts.test`, amountMinor, currency: 'INR', items };
  const res = await fetch(`${stack.baseUrl}/api/orders`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(res.status, 201);
  return { body, created: await res.json() };
}

/** The bill is drawn, the payee is loaded and the QR is in the DOM (set by checkout.js, never a timing guess). */
const waitForBill = (page) => page.waitForSelector('#chit[data-ready="1"][data-view="pay"]');

async function watch(page) {
  const problems = [];
  const external = [];
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => problems.push(`request failed: ${r.url()}`));
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['data:', 'blob:', 'about:'].includes(u.protocol) && u.origin !== stack.baseUrl) external.push(r.url());
  });
  return { problems, external };
}

async function skipIntro(context) {
  await context.addInitScript(() => sessionStorage.setItem('dabara:intro', '1'));
}

test('the QR code rendered on the checkout page decodes to exactly the API upiUri', { ...opts, skip: 'client VPA not provisioned yet' }, async () => {
  const { body, created } = await createOrder();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const watcher = await watch(page);
  await page.goto(`${stack.baseUrl}/checkout/${body.correlationId}`);
  await waitForBill(page);

  const apiQr = await (await fetch(`${stack.baseUrl}/api/checkout/${body.correlationId}/qr`)).json();
  assert.equal(apiQr.upiUri, created.upiUri);

  const qr = page.locator('#qr-frame svg.qr-svg');
  assert.equal(await qr.count(), 1, 'one QR code is in the DOM');
  const png = await qr.screenshot();

  // Decode the pixels the browser actually painted.
  const decoder = await context.newPage();
  const raw = await decoder.evaluate(async (b64) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    const bmp = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, bmp.width, bmp.height);
    return { width, height, data: Array.from(data) };
  }, png.toString('base64'));
  const decoded = jsQR(Uint8ClampedArray.from(raw.data), raw.width, raw.height);
  assert.ok(decoded, 'jsQR found and decoded a QR code in the screenshot');
  assert.equal(decoded.data, apiQr.upiUri);

  const verdict = compareUpiUri(decoded.data, { clientVpa: stack.ids.clientVpa, agencyVpa: stack.ids.agencyVpa, amountMinor: body.amountMinor, correlationId: body.correlationId });
  assert.equal(verdict.outcome, 'PASS', JSON.stringify(verdict));

  // The payee and merchant are printed beside the code.
  assert.equal(await page.locator('#payee-vpa').innerText(), stack.ids.clientVpa);
  assert.equal(await page.locator('#payee-name').innerText(), 'Dabara Coffee Works');
  assert.deepEqual(watcher.problems, []);
  assert.deepEqual(watcher.external, []);
  await context.close();
});

test('a shopper can fill the cart, pay with UPI, and see the stamped, green confirmation', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await skipIntro(context);
  const page = await context.newPage();
  const watcher = await watch(page);
  await page.goto(`${stack.baseUrl}/`);

  assert.equal(await page.locator('#cart-count.is-bump').count(), 0, 'the badge does not animate on load');
  await page.locator('.tile[data-id="dabara-set"] [data-act="add"]').click();
  await page.locator('.tile[data-id="peaberry-250"] [data-act="add"]').click();
  await page.waitForFunction(() => document.getElementById('cart-count').textContent === '2');

  await page.locator('#cart-toggle').click();
  const drawer = page.locator('#cart-drawer');
  await drawer.waitFor({ state: 'visible' });
  assert.equal(await page.locator('#cart-subtotal').innerText(), '₹1,078');
  await page.locator('#cart-pay').click();
  assert.match(await page.locator('#cart-error').innerText(), /receipt/i, 'an empty email is explained, not silently ignored');
  const email = `shopper-${Math.random().toString(16).slice(2, 8)}@receipts.test`;
  await page.locator('#cart-email').fill(email);
  await page.locator('#cart-pay').click();
  await page.waitForURL(/\/checkout\/dab-/);

  await waitForBill(page);
  assert.equal(await page.locator('#bill-total').innerText(), '₹1,078');
  assert.equal(await page.locator('#bill-email').innerText(), email);
  await page.locator('#simulate').click();
  await page.waitForSelector('#success.is-open');

  const heading = await page.locator('#success-title').innerText();
  assert.equal(heading.replace(/\s+/g, ' ').trim(), 'Payment Confirmed · Receipt Sent!');
  assert.match(await page.locator('#ok-order').innerText(), /^ORD-\d+$/);
  assert.equal(await page.locator('#ok-amount').innerText(), '₹1,078');
  assert.equal(await page.locator('#ok-mail').innerText(), `Receipt sent to ${email}`);
  const bg = await page.locator('#success').evaluate((el) => getComputedStyle(el).backgroundColor);
  assert.equal(bg, 'rgb(31, 107, 69)', 'the success screen is betel green');

  const mail = stack.sinks.client.messages.find((m) => m.envelope.rcptTo[0] === email);
  assert.ok(mail, 'the receipt reached the mail sink');
  assert.equal(stack.sinks.client.messages.filter((m) => m.envelope.rcptTo[0] === email).length, 1);
  assert.deepEqual(watcher.problems, []);
  assert.deepEqual(watcher.external, [], 'every request stays on the same origin');
  await context.close();
});

test('the checkout page polls and flips to the paid screen when the order is confirmed elsewhere', opts, async () => {
  const { body } = await createOrder();
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  const page = await context.newPage();
  await page.goto(`${stack.baseUrl}/checkout/${body.correlationId}`);
  await waitForBill(page);
  assert.match(await page.locator('#status-text').innerText(), /Waiting for your payment/);
  const confirm = await fetch(`${stack.baseUrl}/api/checkout/${body.correlationId}/test-confirm`, { method: 'POST' });
  assert.equal(confirm.status, 200);
  await page.waitForSelector('#success.is-open', { timeout: 8000 });
  await context.close();
});

test('an honest failure state appears when confirmation fails, and it is never green', opts, async () => {
  const failing = await createStack({ appDir: APP_DIR, profile: 'A' });
  await failing.start();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const body = { correlationId: newId('fail'), customerEmail: 'who@receipts.test', amountMinor: 64900, currency: 'INR', items: [{ id: 'dabara-set', qty: 1 }] };
    await fetch(`${failing.baseUrl}/api/orders`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    await failing.sinks.client.stop();
    const page = await context.newPage();
    await page.goto(`${failing.baseUrl}/checkout/${body.correlationId}`);
    await waitForBill(page);
    await page.locator('#simulate').click();
    await page.waitForSelector('#failure:not([hidden])');
    assert.match(await page.locator('#failure-title').innerText(), /could not confirm/i);
    assert.match(await page.locator('#failure-reason').innerText(), /receipt could not be sent/i);
    assert.equal(await page.locator('#success').isVisible(), false);
    assert.doesNotMatch(await page.locator('body').innerText(), /Payment Confirmed/);
    const color = await page.locator('#failure-title').evaluate((el) => getComputedStyle(el).color);
    assert.equal(color, 'rgb(143, 45, 38)');
    const order = await (await fetch(`${failing.baseUrl}/api/orders/${body.correlationId}`)).json();
    assert.equal(order.status, 'PENDING_PAYMENT');
  } finally {
    await context.close();
    await failing.stop();
  }
});

test('an unknown bill link shows a calm not-found state', opts, async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const response = await page.goto(`${stack.baseUrl}/checkout/not-a-real-bill`);
  assert.equal(response.status(), 404);
  await page.waitForSelector('#chit[data-ready="1"][data-view="not-found"]');
  assert.equal(await page.locator('#chit-title').innerText(), 'We could not find this bill');
  assert.equal(await page.locator('#simulate').isVisible(), false);
  const text = await page.locator('#main').innerText();
  assert.doesNotMatch(text, /\bNone\b|\bnull\b|\bundefined\b|Loading|NaN/);
  assert.match(text, /Nothing was charged/);
  assert.equal(await page.locator('#bill-no').isVisible(), false);
  assert.equal(await page.locator('#pay-panel').isVisible(), false);
  await context.close();
});

test('the cart drawer keeps focus inside, closes on Escape and returns focus', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await skipIntro(context);
  const page = await context.newPage();
  await page.goto(`${stack.baseUrl}/`);
  await page.locator('.tile[data-id="estate-250"] [data-act="add"]').click();
  await page.locator('#cart-toggle').focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('#cart-drawer.is-open');
  assert.equal(await page.evaluate(() => document.getElementById('cart-drawer').contains(document.activeElement)), true);
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.getElementById('cart-drawer').contains(document.activeElement)), true, `focus stayed inside after ${i + 1} tabs`);
  }
  assert.equal(await page.evaluate(() => document.getElementById('main').hasAttribute('inert')), true, 'the page behind is inert');
  await page.locator('[data-act="inc"]').click();
  assert.equal(await page.locator('.cart-line output').innerText(), '2');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#cart-drawer', { state: 'hidden' });
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'cart-toggle');
  assert.equal(await page.evaluate(() => document.getElementById('main').hasAttribute('inert')), false);
  await context.close();
});

test('the product sheet opens, labels itself and closes on Escape', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await skipIntro(context);
  const page = await context.newPage();
  await page.goto(`${stack.baseUrl}/`);
  await page.locator('.tile[data-id="filter-4cup"] .tile-title').click();
  await page.waitForSelector('#sheet:not([hidden])');
  assert.equal(await page.locator('#sheet-title').innerText(), 'Two-chamber steel filter');
  assert.equal(await page.locator('#sheet [role="img"]').count(), 1, 'the product art has a text alternative');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#sheet', { state: 'hidden' });
  await context.close();
});

test('the first visit plays the preloader once per session, and it can be skipped by keyboard', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.goto(`${stack.baseUrl}/`);
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-intro')), 'play');
  assert.equal(await page.locator('#preloader').isVisible(), true);
  await page.keyboard.press('Tab');
  await page.waitForFunction(() => document.documentElement.getAttribute('data-intro') === 'done');
  assert.equal(await page.locator('#preloader').isVisible(), false);
  await page.reload();
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-intro')), null, 'no second preloader in the same session');
  assert.equal(await page.locator('#preloader').isVisible(), false);
  await context.close();
});

test('reduced motion: no preloader, no scrub or pin, content fully usable', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const watcher = await watch(page);
  await page.goto(`${stack.baseUrl}/`);
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-intro')), null);
  assert.equal(await page.locator('#preloader').isVisible(), false);
  assert.equal(await page.evaluate(() => document.getElementById('pull').classList.contains('is-scrub')), false);
  assert.equal(await page.evaluate(() => document.querySelectorAll('.pin-spacer').length), 0, 'nothing is pinned');
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('lenis')), false, 'smooth scroll is off');
  const visibleSteps = await page.locator('#pull-steps .step-text > p').evaluateAll((ps) => ps.filter((p) => p.offsetHeight > 0).length);
  assert.equal(visibleSteps, 4, 'all four steps of the pull are readable');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.ticker-track')).animationName), 'none');
  assert.equal(await page.evaluate(() => document.body.classList.contains('has-cursor')), false);
  const stream = await page.locator('#stream').evaluate((el) => getComputedStyle(el).strokeDashoffset);
  assert.equal(parseFloat(stream), 0, 'the finished pour is shown');
  await page.locator('.tile[data-id="dabara-set"] [data-act="add"]').click();
  assert.equal(await page.locator('#cart-count').innerText(), '1');
  assert.deepEqual(watcher.problems, []);
  await context.close();
});

test('touch devices never get the custom cursor', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await skipIntro(context);
  const page = await context.newPage();
  await page.goto(`${stack.baseUrl}/`);
  assert.equal(await page.evaluate(() => document.body.classList.contains('has-cursor')), false);
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).cursor), 'auto');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'no horizontal scroll at 390px');
  await context.close();
});

test('the home page makes only same-origin requests, logs no errors and does not shift layout', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await skipIntro(context);
  await context.addInitScript(() => {
    window.__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  const page = await context.newPage();
  const watcher = await watch(page);
  await page.goto(`${stack.baseUrl}/`);
  await page.waitForTimeout(1500);
  for (const y of [1200, 3000, 6000, 9000]) {
    await page.evaluate((top) => window.scrollTo(0, top), y);
    await page.waitForTimeout(250);
  }
  assert.deepEqual(watcher.problems, []);
  assert.deepEqual(watcher.external, []);
  const cls = await page.evaluate(() => window.__cls);
  assert.ok(cls < 0.1, `cumulative layout shift ${cls} should stay under 0.1`);
  await context.close();
});

test('the page has landmarks, a labelled main region and a skip link', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await skipIntro(context);
  const page = await context.newPage();
  await page.goto(`${stack.baseUrl}/`);
  assert.equal(await page.locator('header, [role=banner]').count() >= 1, true);
  assert.equal(await page.locator('main#main').count(), 1);
  assert.equal(await page.locator('footer.site-footer').count(), 1);
  assert.equal(await page.locator('nav[aria-label]').count() >= 2, true);
  assert.equal(await page.locator('h1').count(), 1);
  const unlabelled = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => !(b.textContent.trim() || b.getAttribute('aria-label'))).length);
  assert.equal(unlabelled, 0, 'every button has a name');
  const svgNoAlt = await page.evaluate(() => [...document.querySelectorAll('svg')].filter((s) => !s.closest('[aria-hidden="true"]') && !s.getAttribute('aria-label') && !s.querySelector('title') && s.getAttribute('role') !== 'presentation' && s.getAttribute('aria-labelledby') == null && s.getAttribute('width') !== '0').map((s) => s.getAttribute('class')));
  assert.deepEqual(svgNoAlt, [], 'every visible SVG is labelled or hidden');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'skip-link');
  await context.close();
});

const axeSource = () => readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

async function axeViolations(page) {
  await page.evaluate(axeSource());
  const result = await page.evaluate(() => axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] }));
  return result.violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

test('automated accessibility scan (axe, WCAG 2.1 AA) finds nothing serious on any key screen', opts, async () => {
  const { body } = await createOrder();
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.goto(`${stack.baseUrl}/`);
    await page.waitForTimeout(500);
    assert.deepEqual(await axeViolations(page), [], `home at ${viewport.width}px`);
    await page.locator('.tile[data-id="estate-250"] [data-act="add"]').click();
    await page.locator('#cart-toggle').click();
    await page.waitForSelector('#cart-drawer.is-open');
    assert.deepEqual(await axeViolations(page), [], `cart drawer at ${viewport.width}px`);
    await page.keyboard.press('Escape');
    await page.locator('.tile[data-id="peaberry-250"] .tile-title').click();
    await page.waitForSelector('#sheet:not([hidden])');
    assert.deepEqual(await axeViolations(page), [], `product sheet at ${viewport.width}px`);
    await page.goto(`${stack.baseUrl}/checkout/${body.correlationId}`);
    await waitForBill(page);
    assert.deepEqual(await axeViolations(page), [], `checkout at ${viewport.width}px`);
    await page.locator('#simulate').click();
    await page.waitForSelector('#success.is-open');
    await page.waitForTimeout(400);
    assert.deepEqual(await axeViolations(page), [], `confirmed screen at ${viewport.width}px`);
    await context.close();
    body.correlationId = (await createOrder()).body.correlationId;
  }
});
