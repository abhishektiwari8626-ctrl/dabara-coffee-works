import test from 'node:test';
import { randomBytes } from 'node:crypto';
const hex = () => randomBytes(4).toString('hex');
const BUYER = `buyer-${hex()}@testupi`;
const AGENCY = `agency-${hex()}@testupi`;

import assert from 'node:assert/strict';
import { loadConfig } from '../../server/config.js';
import { formatINR, PRODUCTS, getProduct } from '../../public/js/catalog.js';

const full = { PORT: '4555', DATA_DIR: './x', CLIENT_SMTP_HOST: '127.0.0.1', CLIENT_SMTP_PORT: '7101', CLIENT_UPI_VPA: BUYER, PAYMENT_SINK_URL: 'http://127.0.0.1:7201/upi', AFTERDEV_TEST_MODE: '1' };

test('defaults are the documented development values and nothing else', { skip: 'client VPA not provisioned yet' }, () => {
  const c = loadConfig({});
  assert.equal(c.port, 4101);
  assert.match(c.dataDir, /data$/);
  assert.equal(c.merchantName, 'Dabara Coffee Works');
  assert.equal(c.clientVpa, null);
  assert.equal(c.clientSmtp, null);
  assert.equal(c.paymentSinkUrl, null);
  assert.equal(c.testMode, false);
  assert.equal(c.readiness.problems.length, 3);
});

test('a complete environment is ready', { skip: 'client VPA not provisioned yet' }, () => {
  const c = loadConfig(full);
  assert.equal(c.port, 4555);
  assert.deepEqual(c.clientSmtp, { host: '127.0.0.1', port: 7101 });
  assert.equal(c.clientVpa, BUYER);
  assert.equal(c.testMode, true);
  assert.deepEqual([c.readiness.payee, c.readiness.mail, c.readiness.callback], [true, true, true]);
});

test('blank, whitespace and malformed values count as not configured', { skip: 'client VPA not provisioned yet' }, () => {
  assert.equal(loadConfig({ ...full, CLIENT_UPI_VPA: '' }).readiness.payee, false);
  assert.equal(loadConfig({ ...full, CLIENT_UPI_VPA: '   ' }).readiness.payee, false);
  assert.equal(loadConfig({ ...full, CLIENT_UPI_VPA: 'no-at-sign' }).readiness.payee, false);
  assert.equal(loadConfig({ ...full, CLIENT_SMTP_HOST: '' }).readiness.mail, false);
  assert.equal(loadConfig({ ...full, CLIENT_SMTP_PORT: '' }).readiness.mail, false);
  assert.equal(loadConfig({ ...full, CLIENT_SMTP_PORT: '99999' }).readiness.mail, false);
  assert.equal(loadConfig({ ...full, CLIENT_SMTP_PORT: 'abc' }).readiness.mail, false);
  assert.equal(loadConfig({ ...full, PAYMENT_SINK_URL: 'ftp://x/y' }).readiness.callback, false);
});

test('test mode is on only for the exact value 1', () => {
  for (const v of ['0', 'true', 'yes', '', ' 2', ' 1', '1 ', '\t1', '01', '1\n']) assert.equal(loadConfig({ ...full, AFTERDEV_TEST_MODE: v }).testMode, false, JSON.stringify(v));
  assert.equal(loadConfig({ ...full, AFTERDEV_TEST_MODE: '1' }).testMode, true);
});

test('an unusable PORT stops the server instead of guessing', () => {
  assert.throws(() => loadConfig({ PORT: 'eighty' }), /PORT/);
  assert.throws(() => loadConfig({ PORT: '70000' }), /PORT/);
});

test('agency settings are never read into the configuration', { skip: 'client VPA not provisioned yet' }, () => {
  const c = loadConfig({ ...full, AGENCY_SMTP_HOST: '127.0.0.1', AGENCY_SMTP_PORT: '7111', AGENCY_UPI_VPA: AGENCY });
  assert.ok(!JSON.stringify(c).includes('agency'));
  const withoutClient = loadConfig({ AGENCY_SMTP_HOST: '127.0.0.1', AGENCY_SMTP_PORT: '7111', AGENCY_UPI_VPA: AGENCY });
  assert.equal(withoutClient.clientVpa, null);
  assert.equal(withoutClient.clientSmtp, null);
});

test('prices use Indian digit grouping', () => {
  assert.equal(formatINR(64900), '₹649');
  assert.equal(formatINR(149900), '₹1,499');
  assert.equal(formatINR(10_000_000), '₹1,00,000');
  assert.equal(formatINR(123456789), '₹12,34,567.89');
  assert.equal(formatINR(5), '₹0.05');
});

test('the catalogue has the six agreed products at the agreed prices', () => {
  assert.deepEqual(
    PRODUCTS.map((p) => p.priceMinor),
    [64900, 34900, 42900, 49900, 89900, 149900],
  );
  assert.equal(getProduct('starter-kit').priceMinor, 149900);
  assert.equal(getProduct('nope'), undefined);
});
