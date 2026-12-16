import express from 'express';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { loadConfig, loadEnvFileIfPresent } from './config.js';
import { openDatabase } from './db.js';
import { createOrderStore, CORRELATION_PATTERN } from './orders.js';
import { createConfirmer } from './confirm.js';
import { createApiRouter } from './routes/api.js';
import { renderQrSvg } from './qr.js';
import { formatINR } from '../public/js/catalog.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const publicDir = join(root, 'public');
const modules = join(root, 'node_modules');

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** Vendored browser assets, served from npm packages. Nothing is loaded from a CDN. */
const VENDOR = {
  '/vendor/gsap': 'gsap/dist',
  '/vendor/lenis': 'lenis/dist',
  '/vendor/fonts/bricolage': '@fontsource-variable/bricolage-grotesque',
  '/vendor/fonts/instrument': '@fontsource-variable/instrument-sans',
  '/vendor/fonts/tamil': '@fontsource/noto-sans-tamil',
  '/vendor/fonts/kannada': '@fontsource/noto-sans-kannada',
};

/**
 * The page config is data inside a <script type="application/json"> element. JSON.stringify output is made safe
 * for embedding in HTML: no raw angle brackets or ampersands (so a name can never close the tag or start an
 * entity), and no U+2028 / U+2029 line separators.
 */
export function pageConfig(config) {
  const data = { merchantName: config.merchantName, testMode: config.testMode };
  const json = JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `<script type="application/json" id="app-config">${json}</script>`;
}

export function createApp({ config, db }) {
  const store = createOrderStore(db, config);
  const confirmer = createConfirmer({ config, store });
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);

  app.use((_req, res, next) => {
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '16kb' }));

  app.use(createApiRouter({ config, store, confirmer, isReady: () => true }));

  const sendPage = (file) => async (_req, res, next) => {
    try {
      const html = (await readFile(join(publicDir, file), 'utf8')).replace('<!--APP_CONFIG-->', () => pageConfig(config));
      res.setHeader('Cache-Control', 'no-store');
      res.type('html').send(html);
    } catch (err) {
      next(err);
    }
  };
  app.get('/', sendPage('index.html'));
  app.get('/checkout/:correlationId', async (req, res, next) => {
    if (!CORRELATION_PATTERN.test(req.params.correlationId)) return next();
    try {
      const [order] = store.findAll(req.params.correlationId);
      const qr = order && order.upiUri
        ? renderQrSvg(order.upiUri, { label: `UPI payment QR code for ${formatINR(order.amountMinor)} to ${config.clientVpa}` })
        : '';
      const html = (await readFile(join(publicDir, 'checkout.html'), 'utf8'))
        .replace('<!--APP_CONFIG-->', () => pageConfig(config))
        .replace('<!--QR_SVG-->', () => qr);
      res.setHeader('Cache-Control', 'no-store');
      // The page itself explains a missing bill, but the status says so too.
      res.status(order ? 200 : 404).type('html').send(html);
    } catch (err) {
      next(err);
    }
  });

  for (const [mount, pkgPath] of Object.entries(VENDOR)) {
    app.use(mount, express.static(join(modules, pkgPath), { maxAge: '1h', index: false }));
  }
  app.use(express.static(publicDir, { index: false, maxAge: 0 }));

  app.use((req, res) => {
    if (req.accepts(['html', 'json']) === 'json') return res.status(404).json({ error: 'not_found' });
    res.status(404).type('text').send('Not found');
  });
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid_json' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'payload_too_large' });
    console.error('[server] unhandled error:', err);
    res.status(500).json({ error: 'internal_error' });
  });
  return app;
}

export function start(env = process.env) {
  const config = loadConfig(env);
  const db = openDatabase(config.dataDir);
  const app = createApp({ config, db });
  const server = app.listen(config.port, () => {
    console.log(`[server] ${config.merchantName} listening on port ${config.port}`);
    if (config.readiness.problems.length) {
      console.warn(`[server] checkout is not fully configured: ${config.readiness.problems.join('; ')}`);
    }
  });
  const shutdown = () => {
    server.close(() => {
      try {
        db.close();
      } catch {
        /* already closed */
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return { server, db, config };
}

const entry = Boolean(process.argv[1]) && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (entry) {
  loadEnvFileIfPresent();
  start();
}
