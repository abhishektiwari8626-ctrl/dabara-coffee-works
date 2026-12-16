import jsQR from 'jsqr';
import { launchBrowser, findBrowser } from './browser.js';

// Ways of finding the QR on a bill page without knowing how the app draws it.
const QR_SELECTORS = ['svg.qr-svg', '[data-qr]', '#qr-frame svg', '#qr-frame canvas', '#qr-frame img', 'img[alt*="QR" i]', 'svg[aria-label*="QR" i]', 'canvas'];

/** Decode a canvas-sized RGBA image with jsQR, trying both polarities. */
export function decodeRgba(data, width, height) {
  const code = jsQR(Uint8ClampedArray.from(data), width, height, { inversionAttempts: 'attemptBoth' });
  return code ? code.data : null;
}

export const browserAvailable = () => Boolean(findBrowser());

/**
 * Open the bill page in a real browser, find the QR element, screenshot it and decode the pixels the browser
 * painted. Returns { domQrElementPresent, decodedText, viewport } or { error }.
 */
export async function decodeRenderedQr(baseUrl, correlationId, { browser, viewport = { width: 1280, height: 900 }, timeoutMs = 10_000 } = {}) {
  const own = browser ? null : await launchBrowser();
  const b = browser ?? own;
  const context = await b.newContext({ viewport, deviceScaleFactor: 2 });
  try {
    const page = await context.newPage();
    try {
      await page.goto(`${baseUrl}/checkout/${encodeURIComponent(correlationId)}`, { waitUntil: 'load', timeout: timeoutMs });
    } catch (err) {
      return { error: `page did not load: ${err.message.split('\n')[0]}` };
    }
    const selector = QR_SELECTORS.join(', ');
    try {
      await page.waitForSelector(selector, { state: 'attached', timeout: timeoutMs });
    } catch {
      return { domQrElementPresent: false, decodedText: null, viewport };
    }
    const qr = page.locator(selector).first();
    await qr.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const png = await qr.screenshot();
    // Decode inside the browser so no image library is needed on this side.
    const decoder = await context.newPage();
    const raw = await decoder.evaluate(async (b64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const canvas = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const { data, width, height } = ctx.getImageData(0, 0, bmp.width, bmp.height);
      return { width, height, data: Array.from(data) };
    }, png.toString('base64'));
    return { domQrElementPresent: true, decodedText: decodeRgba(raw.data, raw.width, raw.height), viewport };
  } finally {
    await context.close();
    await own?.close();
  }
}

/**
 * Browserless check of the same thing: read the <svg class="qr-svg"> the server put in the page, paint its
 * module path onto a pixel grid and decode that. Recognises the simple "M x y h n v1 h-n z" run format.
 * Returns { domQrElementPresent, decodedText } or { error } when the markup is not in that format.
 */
export function decodeStaticQr(html) {
  const svg = /<svg\b[^>]*class="[^"]*\bqr-svg\b[^"]*"[^>]*>[\s\S]*?<\/svg>/.exec(html);
  if (!svg) return { domQrElementPresent: false, decodedText: null };
  const view = /viewBox="0 0 (\d+) (\d+)"/.exec(svg[0]);
  const d = /<path[^>]*\sd="([^"]+)"/.exec(svg[0]);
  if (!view || !d) return { error: 'the QR svg is not in the module-path format this check understands' };
  const total = Number(view[1]);
  const scale = 8;
  const size = total * scale;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  const runs = [...d[1].matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)];
  if (runs.length === 0) return { error: 'no module runs found in the QR path' };
  for (const [, xs, ys, ws] of runs) {
    const [x, y, w] = [Number(xs), Number(ys), Number(ws)];
    for (let py = y * scale; py < (y + 1) * scale; py++) {
      for (let px = x * scale; px < (x + w) * scale; px++) {
        const at = (py * size + px) * 4;
        pixels[at] = pixels[at + 1] = pixels[at + 2] = 0;
      }
    }
  }
  return { domQrElementPresent: true, decodedText: decodeRgba(pixels, size, size) };
}
