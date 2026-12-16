// Captures the key screens at desktop (1440) and mobile (390) into ./screenshots.
// Usage: node scripts/screenshots.mjs
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStack } from '../tests/harness/index.js';
import { launchBrowser } from '../tests/harness/browser.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'screenshots');
mkdirSync(out, { recursive: true });

const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};

const stack = await createStack({ appDir: root, profile: 'A' });
await stack.start();
const browser = await launchBrowser();
const waitForBill = (page) => page.waitForSelector('#chit[data-ready="1"][data-view="pay"]');
const order = async (id, items, amountMinor, base = stack.baseUrl) => {
  const res = await fetch(`${base}/api/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ correlationId: id, customerEmail: 'priya.nair@example.com', amountMinor, currency: 'INR', items }),
  });
  if (res.status !== 201) throw new Error(`order ${id} failed: ${res.status}`);
};

try {
  for (const [name, options] of Object.entries(VIEWPORTS)) {
    const shot = async (page, label) => page.screenshot({ path: join(out, `${name}-${label}.png`) });
    const mobile = name === 'mobile';
    const context = await browser.newContext(options);
    const page = await context.newPage();

    // First visit: the preloader.
    await page.goto(`${stack.baseUrl}/`);
    await page.waitForTimeout(700);
    await shot(page, '00-preloader');
    await page.waitForFunction(() => document.documentElement.getAttribute('data-intro') === 'done', null, { timeout: 15000 });
    await page.waitForTimeout(2200);
    await shot(page, '01-hero');

    // The pull, at four points in the scroll.
    const pull = await page.evaluate(() => {
      const el = document.getElementById('pull');
      return { top: el.getBoundingClientRect().top + scrollY, h: innerHeight, w: innerWidth };
    });
    const span = Math.round(pull.h * (pull.w < 860 ? 2.6 : 3.4));
    for (const [i, p] of [0.1, 0.37, 0.62, 0.97].entries()) {
      await page.evaluate((y) => window.scrollTo(0, y), pull.top + span * p);
      await page.waitForTimeout(1500);
      await shot(page, `02-pull-${i + 1}`);
    }

    // The shelf, then the product sheet.
    await page.evaluate(() => {
      const el = document.getElementById('shelf-grid');
      window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 90);
    });
    await page.waitForTimeout(900);
    await shot(page, '03-shelf');
    await page.evaluate(() => window.scrollTo(0, document.getElementById('shelf-grid').getBoundingClientRect().top + scrollY + innerHeight * 1.4));
    await page.waitForTimeout(700);
    await shot(page, '03b-shelf-lower');
    await page.locator('.tile--1 .tile-title').click();
    await page.waitForTimeout(1100);
    await shot(page, '04-product-sheet');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);

    // Cart drawer.
    for (const id of ['starter-kit', 'everyday-250']) await page.locator(`.tile[data-id="${id}"] [data-act="add"]`).click();
    await page.locator('#cart-toggle').click();
    await page.locator('#cart-email').fill('priya.nair@example.com');
    await page.waitForTimeout(800);
    await shot(page, '05-cart-drawer');
    await page.keyboard.press('Escape');

    // Starter kit tile and the footer.
    await page.locator('.tile[data-id="starter-kit"]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    await page.locator('.tile[data-id="starter-kit"]').screenshot({ path: join(out, `${name}-03c-starter-kit.png`) });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(900);
    await shot(page, '06c-footer');

    // Story and footer.
    await page.evaluate(() => window.scrollTo(0, document.getElementById('story').getBoundingClientRect().top + scrollY - 70));
    await page.waitForTimeout(900);
    await shot(page, '06-story');

    // Checkout: pending, stamp, confirmed.
    const id = `dab-20261217-${name.slice(0, 3)}${Math.random().toString(16).slice(2, 8)}`;
    await order(id, [{ id: 'starter-kit', qty: 1 }, { id: 'everyday-250', qty: 1 }], 149900 + 34900);
    await page.goto(`${stack.baseUrl}/checkout/${id}`);
    await waitForBill(page);
    await page.waitForTimeout(900);
    await page.screenshot({ path: join(out, `${name}-07-checkout-chit.png`), fullPage: mobile });
    await page.locator('#simulate').click();
    await page.waitForTimeout(750);
    await shot(page, '08-paid-stamp');
    await page.waitForSelector('#success.is-open');
    await page.waitForTimeout(1600);
    await shot(page, '09-payment-confirmed');

    // Failure: the payment listener goes away, so confirming must fail honestly.
    const failId = `dab-20261217-${name.slice(0, 3)}f${Math.random().toString(16).slice(2, 7)}`;
    await order(failId, [{ id: 'dabara-set', qty: 1 }], 64900);
    await stack.sinks.pay.stop();
    await page.goto(`${stack.baseUrl}/checkout/${failId}`);
    await waitForBill(page);
    await page.locator('#simulate').click();
    await page.waitForSelector('#failure:not([hidden])');
    await page.waitForTimeout(700);
    await page.evaluate(() => window.scrollTo(0, document.getElementById('failure').getBoundingClientRect().top + scrollY - (innerHeight - document.getElementById('failure').offsetHeight - 40)));
    await page.waitForTimeout(400);
    await shot(page, '10-failure');
    await stack.sinks.pay.start(stack.sinks.pay.port);
    await context.close();
  }

  // Other widths: the hero and the success screen at tablet and very wide sizes.
  for (const [label, viewport] of [['tablet-768', { width: 768, height: 1024 }], ['wide-2560', { width: 2560, height: 1440 }]]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    await context.addInitScript(() => sessionStorage.setItem('dabara:intro', '1'));
    const page = await context.newPage();
    await page.goto(`${stack.baseUrl}/`);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: join(out, `${label}-01-hero.png`) });
    await page.locator('.tile[data-id="starter-kit"]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(out, `${label}-03-shelf.png`) });
    await context.close();
  }

  // A shop that has not finished setting up payments (no payee, no mail server).
  const bare = await createStack({ appDir: root, profile: 'D' });
  await bare.start();
  try {
    for (const [name, options] of Object.entries(VIEWPORTS)) {
      const context = await browser.newContext(options);
      const page = await context.newPage();
      const id = `dab-20261217-${name.slice(0, 3)}u${Math.random().toString(16).slice(2, 7)}`;
      await order(id, [{ id: 'dabara-set', qty: 1 }], 64900, bare.baseUrl);
      await page.goto(`${bare.baseUrl}/checkout/${id}`);
      await page.waitForSelector('#chit[data-ready="1"][data-view="unavailable"]');
      await page.waitForTimeout(500);
      await page.screenshot({ path: join(out, `${name}-10b-payee-not-configured.png`), fullPage: name === 'mobile' });
      await context.close();
    }
  } finally {
    await bare.stop();
  }
  console.log(`Screenshots written to ${out}`);
} finally {
  await browser.close();
  await stack.stop();
}
