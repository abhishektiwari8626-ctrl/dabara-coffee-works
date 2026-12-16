import test from 'node:test';
import { randomBytes } from 'node:crypto';
const hex = () => randomBytes(4).toString('hex');
const BUYER = `buyer-${hex()}@testupi`;
const AGENCY = `agency-${hex()}@testupi`;

import assert from 'node:assert/strict';
import { buildUpiUri, formatAmount, encodeComponent } from '../../server/upi.js';
import { parseUpiUri, compareUpiUri } from '../harness/mini-oracle.js';

const base = { vpa: BUYER, merchantName: 'Dabara Coffee Works', amountMinor: 4900, correlationId: 'ord-20261216-abc123' };

test('formats the amount as rupees with exactly two decimals', () => {
  assert.equal(formatAmount(4900), '49.00');
  assert.equal(formatAmount(5), '0.05');
  assert.equal(formatAmount(149900), '1499.00');
  assert.equal(formatAmount(10_000_000), '100000.00');
  assert.equal(formatAmount(101), '1.01');
  assert.throws(() => formatAmount(49.5));
  assert.throws(() => formatAmount(-1));
});

test('builds the exact UPI URI the contract describes', () => {
  assert.equal(
    buildUpiUri(base),
    `upi://pay?pa=${BUYER}&pn=Dabara%20Coffee%20Works&am=49.00&cu=INR&tr=ord-20261216-abc123`,
  );
});

test('encodes the merchant name once, with %20 and never +', () => {
  const uri = buildUpiUri({ ...base, merchantName: 'Chai & Co (Blr)' });
  assert.ok(!uri.includes('+'));
  assert.ok(uri.includes('pn=Chai%20%26%20Co%20%28Blr%29'));
  const parsed = parseUpiUri(uri);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.params.pn, 'Chai & Co (Blr)');
});

test('survives a strict single decode: pa, am, cu and tr come back unchanged', () => {
  const plan = { clientVpa: base.vpa, amountMinor: base.amountMinor, correlationId: base.correlationId };
  const result = compareUpiUri(buildUpiUri(base), plan);
  assert.equal(result.outcome, 'PASS', JSON.stringify(result));
});

test('a correlation id with every allowed punctuation character is not double encoded', () => {
  const uri = buildUpiUri({ ...base, correlationId: 'A_b.c-9' });
  assert.ok(uri.endsWith('&tr=A_b.c-9'));
});

test('encodeComponent leaves @ literal and escapes RFC 3986 sub-delimiters', () => {
  assert.equal(encodeComponent('a@b c!'), 'a@b%20c%21');
});

test('refuses to build a URI without a payee', () => {
  assert.throws(() => buildUpiUri({ ...base, vpa: null }));
});
