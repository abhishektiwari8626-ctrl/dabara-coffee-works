import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReceiptMessage, displayName, asciiText } from '../../server/mail.js';

const order = (overrides = {}) => ({
  correlationId: 'c-0123456789abcdef',
  orderId: 'ORD-1007',
  customerEmail: 'shopper-a1b2@receipts.test',
  amountMinor: 4900,
  items: [],
  ...overrides,
});

const LABELLED = (o) => [`correlationId: ${o.correlationId}`, `orderId: ${o.orderId}`, `recipient: ${o.customerEmail}`, `amountMinor: ${o.amountMinor}`, 'currency: INR'];

const NAMES = [
  'Dabara Coffee Works',
  'Dabara Kāpi Works',
  'Dabara, Coffee <Works>',
  'Say "hi" \\ there',
  'தமிழ் காபி',
  'Ünïcödé Café ☕',
  'x'.repeat(300),
];

test('the From display name is quoted, or RFC 2047 encoded when it is not ASCII', () => {
  assert.equal(displayName('Dabara Coffee Works'), '"Dabara Coffee Works"');
  assert.equal(displayName('Dabara, Coffee <Works>'), '"Dabara, Coffee <Works>"');
  assert.equal(displayName('Say "hi" \\ there'), '"Say \\"hi\\" \\\\ there"');
  assert.match(displayName('Dabara Kāpi Works'), /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=(\r\n =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=)*$/);
  // Header injection through the name is flattened to spaces.
  assert.equal(displayName('a\r\nBcc: x@y.test'), '"a Bcc: x@y.test"');
  for (const word of displayName('தமிழ் காபி தமிழ் காபி தமிழ்').split('\r\n ')) assert.ok(word.length <= 75, `encoded word is ${word.length} characters`);
});

test('whatever the shop is called, the receipt is 7bit ASCII and the labelled lines are byte-exact', () => {
  for (const name of NAMES) {
    const o = order();
    const message = buildReceiptMessage(o, name);
    assert.ok(/^[\x00-\x7f]*$/.test(message), `non-ASCII byte in the message for ${JSON.stringify(name)}`);
    assert.ok(!/(^|[^\r])\n/.test(message), 'bare LF found');
    const [head, body] = message.split('\r\n\r\n');
    assert.match(head, /Content-Transfer-Encoding: 7bit/);
    assert.deepEqual(body.split('\r\n').slice(0, 5), LABELLED(o), 'the five labelled lines come first, unaltered');
    for (const line of message.split('\r\n')) assert.ok(line.length <= 998);
    // The From header is exactly one logical header whatever the name contained.
    const from = head.split('\r\n').filter((l, i, all) => l.startsWith('From:') || (/^ /.test(l) && all.slice(0, i).some((p) => p.startsWith('From:'))));
    assert.match(from.join(' '), /<receipts@dabara-coffee\.invalid>$/);
    assert.equal(head.split('\r\n').filter((l) => /^(To|Bcc|Cc):/i.test(l)).length, 1, 'only the To header exists');
  }
});

test('accents are folded and unrepresentable names fall back to plain words', () => {
  assert.equal(asciiText('Dabara Kāpi Works'), 'Dabara Kapi Works');
  assert.equal(asciiText('தமிழ்'), 'the shop');
  assert.equal(asciiText('a\r\nBcc: x@y.test'), 'a Bcc: x@y.test');
});

test('the recipient line carries each order\'s own address', () => {
  const a = buildReceiptMessage(order({ customerEmail: 'one-aa11@receipts.test', correlationId: 'c-one' }), 'Dabara Coffee Works');
  const b = buildReceiptMessage(order({ customerEmail: 'two-bb22@receipts.test', correlationId: 'c-two' }), 'Dabara Coffee Works');
  assert.match(a, /recipient: one-aa11@receipts\.test\r\n/);
  assert.match(b, /recipient: two-bb22@receipts\.test\r\n/);
  assert.match(b, /correlationId: c-two\r\n/);
  assert.ok(!b.includes('one-aa11'));
});
