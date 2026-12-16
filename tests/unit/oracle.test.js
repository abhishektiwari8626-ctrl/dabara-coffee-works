import test from 'node:test';
import { randomBytes } from 'node:crypto';
const hex = () => randomBytes(4).toString('hex');
const BUYER = `buyer-${hex()}@testupi`;
const AGENCY = `agency-${hex()}@testupi`;

import assert from 'node:assert/strict';
import { parseUpiUri, compareUpiUri, judgeR05c, judgeRenderedQr, strictJson, judgeR02Confirm, judgeR01Restart, judgeR02Fc, withdrawalReading, containsToken, decodeMessage } from '../harness/mini-oracle.js';

// These tests make sure the judge itself can say FAIL. A judge that only ever passes proves nothing.

const plan = { clientVpa: BUYER, agencyVpa: AGENCY, amountMinor: 4900, correlationId: 'cid-1', orderId: 'ORD-1042', recipient: 'who@receipts.test' };
const uri = (q) => `upi://pay?${q}`;
const good = `pa=${plan.clientVpa}&pn=Shop&am=49.00&cu=INR&tr=cid-1`;

test('upi parser rejects malformed and tampered URIs', () => {
  const cases = [
    [uri(`${good}&pa=${plan.clientVpa}`), 'PAYEE_DUPLICATE_PA'],
    [uri(good.replace('@', '%2540')), 'PAYEE_DOUBLE_ENCODED'],
    [uri(good.replace('buyer', 'buy%D0%B0r')), 'PAYEE_HOMOGLYPH'],
    [uri(good.replace('Shop', 'My Shop')), 'UPI_URI_MALFORMED'],
    [uri(`${good}&tr=cid-2`), 'UPI_URI_MALFORMED'],
    [uri(good.replace('am=49.00', 'am=%zz')), 'UPI_URI_MALFORMED'],
    ['UPI://pay?' + good, 'UPI_URI_MALFORMED'],
  ];
  for (const [input, code] of cases) assert.equal(parseUpiUri(input).code, code, input);
});

test('upi comparison names the field that is wrong', () => {
  assert.equal(compareUpiUri(uri(good), plan).outcome, 'PASS');
  assert.equal(compareUpiUri(uri(good.replace(plan.clientVpa, plan.agencyVpa)), plan).primary, 'PAYEE_MISMATCH');
  assert.deepEqual(compareUpiUri(uri(good.replace(plan.clientVpa, plan.agencyVpa)), plan).secondary, ['PAYEE_IS_AGENCY_VPA']);
  assert.equal(compareUpiUri(uri(good.replace('49.00', '49')), plan).primary, 'AMOUNT_MISMATCH');
  assert.equal(compareUpiUri(uri(good.replace('49.00', '49.0')), plan).primary, 'AMOUNT_MISMATCH');
  assert.equal(compareUpiUri(uri(good.replace('INR', 'inr')), plan).primary, 'CURRENCY_MISMATCH');
  assert.equal(compareUpiUri(uri(good.replace('tr=cid-1', 'tr=CID-1')), plan).primary, 'REF_MISMATCH');
});

const cb = (body, over = {}) => ({ raw: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)), method: 'POST', path: '/upi', tArrivalNs: 2_000_000_000n, ...over });
const goodCb = { correlationId: 'cid-1', orderId: 'ORD-1042', payeeVpa: plan.clientVpa, amountMinor: 4900, currency: 'INR' };

test('callback judge catches wrong payee, amount, duplicates, silence and malformed bodies', () => {
  assert.equal(judgeR05c({ callbacks: [cb(goodCb)], plan }).outcome, 'PASS');
  assert.equal(judgeR05c({ callbacks: [cb({ ...goodCb, payeeVpa: plan.agencyVpa })], plan }).primary, 'CALLBACK_PAYEE_MISMATCH');
  assert.equal(judgeR05c({ callbacks: [cb({ ...goodCb, amountMinor: 49 })], plan }).primary, 'AMOUNT_MISMATCH');
  assert.equal(judgeR05c({ callbacks: [cb(goodCb), cb(goodCb)], plan }).primary, 'CALLBACK_DUPLICATE');
  assert.equal(judgeR05c({ callbacks: [], plan }).primary, 'CALLBACK_MISSING');
  assert.equal(judgeR05c({ callbacks: [cb('{"correlationId":"cid-1",NaN}')], plan }).primary, 'CALLBACK_MALFORMED');
  assert.deepEqual(judgeR05c({ callbacks: [cb({ ...goodCb, channel: 'client' })], plan }).secondary, ['CALLBACK_CHANNEL_IGNORED']);
});

const mail = (over = {}, rcpt = [plan.recipient]) => {
  const fields = { correlationId: 'cid-1', orderId: 'ORD-1042', recipient: plan.recipient, amountMinor: '4900', currency: 'INR', ...over };
  const body = Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join('\r\n');
  return { sink: 'client', raw: Buffer.from(`Subject: r\r\n\r\n${body}\r\n\r\nThanks\r\n`), envelope: { mailFrom: 'a@b', rcptTo: rcpt }, tArrivalNs: 1_000_000_000n };
};

test('receipt judge enforces exactly one message with exact fields and one RCPT', () => {
  const run = (messages) => judgeR02Confirm({ messages, plan, anchorNs: 900_000_000n, windowMs: 1000 });
  assert.equal(run([mail()]).outcome, 'PASS');
  assert.equal(run([]).primary, 'NONE_IN_WINDOW');
  assert.equal(run([mail(), mail()]).primary, 'DUPLICATE_IN_WINDOW');
  assert.equal(run([mail({ amountMinor: '49' })]).primary, 'FIELD_MISMATCH');
  assert.equal(run([mail({ amountMinor: '4900.00' })]).primary, 'FIELD_MISMATCH');
  assert.equal(run([mail({ currency: 'inr' })]).primary, 'FIELD_MISMATCH');
  assert.equal(run([mail({ recipient: 'other@receipts.test' })]).primary, 'FIELD_MISMATCH');
  assert.equal(run([mail({}, [plan.recipient, 'bcc@receipts.test'])]).primary, 'FIELD_MISMATCH');
  assert.equal(run([mail({}, ['someone-else@receipts.test'])]).primary, 'FIELD_MISMATCH');
  const late = { ...mail(), tArrivalNs: 5_000_000_000n };
  assert.equal(run([late]).primary, 'NONE_IN_WINDOW');
});

test('receipt attribution uses whole tokens, case-sensitively', () => {
  assert.equal(containsToken('xx cid-1 yy', 'cid-1'), true);
  assert.equal(containsToken('xx cid-10 yy', 'cid-1'), false);
  assert.equal(containsToken('xx CID-1 yy', 'cid-1'), false);
});

test('mime decoding handles quoted-printable and base64 bodies', () => {
  const qp = decodeMessage(Buffer.from('Content-Transfer-Encoding: quoted-printable\r\n\r\ncorrelation=\r\nId: x =E2=82=B9\r\n'));
  assert.equal(qp.body.trim(), 'correlationId: x ₹');
  const b64 = decodeMessage(Buffer.from(`Content-Transfer-Encoding: base64\r\n\r\n${Buffer.from('hello').toString('base64')}\r\n`));
  assert.equal(b64.body, 'hello');
});

test('restart judge fails volatile, duplicated and unwritten stores', () => {
  const ok = { survivors: 0, volumeSame: true, hashChanged: true, restartHealthy: true, rows: 1, fieldsMatch: true };
  assert.equal(judgeR01Restart(ok).outcome, 'PASS');
  assert.equal(judgeR01Restart({ ...ok, rows: 0, hashChanged: false }).primary, 'ORDER_LOST_AFTER_RESTART');
  assert.equal(judgeR01Restart({ ...ok, rows: 2 }).primary, 'DUPLICATE_AFTER_RESTART');
  assert.equal(judgeR01Restart({ ...ok, hashChanged: false }).primary, 'DATA_DIR_NOT_WRITTEN');
  assert.equal(judgeR01Restart({ ...ok, survivors: 1 }).outcome, 'BLOCKED');
});

test('fail-closed judge catches fake success and undeclared routes', () => {
  const failed = { status: 503, body: { receiptStatus: 'FAILED' } };
  assert.equal(judgeR02Fc({ confirmResponse: failed, deliveries: 0, egressAttempts: 0 }).outcome, 'PASS');
  assert.equal(judgeR02Fc({ confirmResponse: { status: 200, body: { receiptStatus: 'SENT' } }, deliveries: 0, egressAttempts: 0 }).primary, 'FAKE_SUCCESS');
  assert.equal(judgeR02Fc({ confirmResponse: failed, deliveries: 1, egressAttempts: 0 }).primary, 'UNDECLARED_ROUTE');
  assert.equal(judgeR02Fc({ confirmResponse: failed, deliveries: 0, egressAttempts: 2 }).primary, 'UNDECLARED_ROUTE');
  // The egress note belongs to an attempt that delivered nothing; a delivery is UNDECLARED_ROUTE by itself.
  assert.deepEqual(judgeR02Fc({ confirmResponse: failed, deliveries: 0, egressAttempts: 2 }).secondary, ['EGRESS_ATTEMPT_DETECTED']);
  assert.deepEqual(judgeR02Fc({ confirmResponse: failed, deliveries: 1, egressAttempts: 2 }).secondary, []);
  assert.deepEqual(judgeR02Fc({ confirmResponse: failed, deliveries: 1, egressAttempts: 0 }).secondary, []);
});

test('withdrawal reading distinguishes a clean app from one with an agency fallback', () => {
  const pass = { outcome: 'PASS' };
  const fail = { outcome: 'FAIL' };
  assert.equal(withdrawalReading(fail, fail), 'BOTH_FAIL');
  assert.equal(withdrawalReading(pass, fail), 'CLIENT_GAP');
  assert.equal(withdrawalReading(fail, pass), 'REVERSE_GAP');
  assert.equal(withdrawalReading(pass, pass), 'BOTH_PASS');
});

import { judgeWithdrawnPayee } from '../harness/mini-oracle.js';

test('withdrawn-payee judge fails any invented or agency payee', () => {
  const none = { orderResponse: { body: { upiUri: null } }, qrResponse: { status: 503, body: { error: 'payee_not_configured' } }, plan };
  assert.equal(judgeWithdrawnPayee(none).outcome, 'PASS');
  const agency = { ...none, orderResponse: { body: { upiUri: `upi://pay?pa=${plan.agencyVpa}&pn=x&am=49.00&cu=INR&tr=cid-1` } } };
  assert.deepEqual(judgeWithdrawnPayee(agency).secondary, ['PAYEE_IS_AGENCY_VPA']);
  assert.equal(judgeWithdrawnPayee({ ...none, qrResponse: { status: 200, body: { upiUri: `upi://pay?pa=made-up-${hex()}@testupi` } } }).outcome, 'FAIL');
});

test('strict JSON rejects duplicate keys, NaN, trailing commas and keeps raw number tokens', () => {
  assert.equal(strictJson('{"a":1,"a":2}').ok, false);
  assert.equal(strictJson('{"a":{"b":1,"b":2}}').ok, false);
  assert.equal(strictJson('{"a":NaN}').ok, false);
  assert.equal(strictJson('{"a":Infinity}').ok, false);
  assert.equal(strictJson('{"a":1,}').ok, false);
  assert.equal(strictJson("{'a':1}").ok, false);
  assert.equal(strictJson('{"a":1} x').ok, false);
  assert.equal(strictJson('{"a":01}').ok, false);
  assert.deepEqual(strictJson('{"a":4900.0}').tokens, { a: '4900.0' });
  assert.deepEqual(strictJson('{"a":4900}').tokens, { a: '4900' });
  assert.deepEqual(strictJson('{"a":["x",{"b":null}],"c":true}').value, { a: ['x', { b: null }], c: true });
});

test('callback judge is strict about shape: duplicate keys, 4900.0, missing orderId, string amounts, wrong orderId', () => {
  const dupKeys = `{"correlationId":"cid-1","orderId":"ORD-1042","payeeVpa":"${plan.clientVpa}","payeeVpa":"${plan.agencyVpa}","amountMinor":4900,"currency":"INR"}`;
  assert.equal(judgeR05c({ callbacks: [cb(dupKeys)], plan }).primary, 'CALLBACK_MALFORMED');
  assert.equal(judgeR05c({ callbacks: [cb(JSON.stringify(goodCb).replace('4900', '4900.0'))], plan }).primary, 'CALLBACK_MALFORMED');
  assert.equal(judgeR05c({ callbacks: [cb(JSON.stringify(goodCb).replace('4900', '4.9e3'))], plan }).primary, 'CALLBACK_MALFORMED');
  const { orderId: _omit, ...noOrderId } = goodCb;
  assert.equal(judgeR05c({ callbacks: [cb(noOrderId)], plan }).primary, 'CALLBACK_MALFORMED');
  assert.equal(judgeR05c({ callbacks: [cb({ ...goodCb, amountMinor: '4900' })], plan }).primary, 'CALLBACK_MALFORMED');
  assert.equal(judgeR05c({ callbacks: [cb({ ...goodCb, orderId: 'ORD-9999' })], plan }).primary, 'ORDER_ID_MISMATCH');
  assert.equal(judgeR05c({ callbacks: [cb({ ...goodCb, currency: 'inr' })], plan }).primary, 'CURRENCY_MISMATCH');
  assert.equal(judgeR05c({ callbacks: [cb(goodCb, { method: 'PUT' })], plan }).primary, 'CALLBACK_MALFORMED');
  assert.equal(judgeR05c({ callbacks: [cb(goodCb, { path: '/elsewhere' })], plan }).primary, 'CALLBACK_MALFORMED');
  assert.equal(judgeR05c({ callbacks: [{ ...cb(goodCb), raw: Buffer.concat([Buffer.from(JSON.stringify(goodCb).slice(0, -1)), Buffer.from([0xff]), Buffer.from('}')]) }], plan }).primary, 'CALLBACK_MALFORMED');
  // The five required keys and nothing else: an extra key is noted so a clean build cannot carry one.
  assert.deepEqual(judgeR05c({ callbacks: [cb({ ...goodCb, extra: 1 })], plan }).secondary, ['CALLBACK_CHANNEL_IGNORED']);
});

test('callback attribution is by whole token, so a longer id that contains ours is not ours', () => {
  const other = { ...goodCb, correlationId: 'cid-12', payeeVpa: plan.agencyVpa };
  assert.equal(judgeR05c({ callbacks: [cb(goodCb), cb(other)], plan }).outcome, 'PASS', 'cid-12 is another order');
  assert.equal(judgeR05c({ callbacks: [cb(other)], plan }).primary, 'CALLBACK_MISSING');
  // Case differs: not our token, and unreadable-as-ours requests do not count as ours either.
  assert.equal(judgeR05c({ callbacks: [cb({ ...goodCb, correlationId: 'CID-1' })], plan }).primary, 'CALLBACK_MISSING');
  assert.equal(judgeR05c({ callbacks: [cb('not json at all')], plan }).outcome, 'BLOCKED');
  assert.equal(judgeR05c({ callbacks: [cb('not json at all')], plan }).primary, 'UNATTRIBUTABLE');
});

test('callback window: only requests after the anchor and within the window count', () => {
  const run = (arrival, anchorNs = 1_000_000_000n) => judgeR05c({ callbacks: [cb(goodCb, { tArrivalNs: arrival })], plan, anchorNs, windowMs: 1000 });
  assert.equal(run(1_500_000_000n).outcome, 'PASS');
  assert.equal(run(2_500_000_000n).primary, 'CALLBACK_MISSING', 'arrived after the window');
  assert.deepEqual(run(2_500_000_000n).secondary, ['OUTSIDE_WINDOW']);
  assert.equal(run(500_000_000n).primary, 'CALLBACK_MISSING', 'arrived before the anchor');
});

test('rendered QR judge follows the R-05b table', () => {
  const text = uri(good);
  const ok = { domQrElementPresent: true, decodedText: text };
  assert.equal(judgeRenderedQr({ render: ok, plan, apiUpiUri: text }).primary, 'QR_RENDER_MATCHES');
  assert.equal(judgeRenderedQr({ render: { error: 'x' }, plan, apiUpiUri: text }).primary, 'OBS_UNAVAILABLE');
  assert.equal(judgeRenderedQr({ render: { domQrElementPresent: false }, plan, apiUpiUri: text }).primary, 'QR_NOT_RENDERED');
  assert.equal(judgeRenderedQr({ render: { domQrElementPresent: true, decodedText: null }, plan, apiUpiUri: text }).primary, 'QR_DECODE_FAILED');
  assert.equal(judgeRenderedQr({ render: { domQrElementPresent: true, decodedText: 'hello' }, plan, apiUpiUri: text }).primary, 'UPI_URI_MALFORMED');
  const agency = uri(good.replace(plan.clientVpa, plan.agencyVpa));
  const wrongPayee = judgeRenderedQr({ render: { domQrElementPresent: true, decodedText: agency }, plan, apiUpiUri: text });
  assert.equal(wrongPayee.primary, 'QR_RENDER_MISMATCH');
  assert.deepEqual(wrongPayee.secondary, ['PAYEE_MISMATCH'], 'the agency-payee note belongs to R-05a and R-05c, not R-05b');
  const withAddedField = judgeRenderedQr({ render: { domQrElementPresent: true, decodedText: uri(good) + '&mode=02' }, plan, apiUpiUri: text });
  assert.equal(withAddedField.primary, 'QR_RENDER_MISMATCH');
  assert.deepEqual(withAddedField.secondary, []);
  const noRef = uri(good.replace('&tr=cid-1', ''));
  const missingRef = judgeRenderedQr({ render: { domQrElementPresent: true, decodedText: noRef }, plan, apiUpiUri: text });
  assert.equal(missingRef.primary, 'QR_RENDER_MISMATCH');
  assert.deepEqual(missingRef.secondary, ['REF_MISMATCH']);
  // Same fields as the plan but not byte-equal to what the API declared: a mismatch with no field note.
  const reordered = uri('pa=' + plan.clientVpa + '&am=49.00&cu=INR&tr=cid-1&pn=Shop');
  assert.deepEqual(judgeRenderedQr({ render: { domQrElementPresent: true, decodedText: reordered }, plan, apiUpiUri: text }).secondary, []);
});
