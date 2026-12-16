import test from 'node:test';
import assert from 'node:assert/strict';
import { withStack, call, validOrder } from '../helpers.js';

const readConfig = (html) => {
  const found = [...html.matchAll(/<script type="application\/json" id="app-config">([\s\S]*?)<\/script>/g)];
  assert.equal(found.length, 1, 'exactly one app-config script element');
  return JSON.parse(found[0][1]);
};

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
// Names that break naive string-replace templating or HTML embedding.
const NASTY = [
  "Kaapi $' & Co",
  'Kaapi $& $` $1 $$ Works',
  'Works</script><script>window.pwned=1</script>',
  'Quote "double" and \'single\' and \\ backslash',
  `Line sep ${LS} and para sep ${PS} and <!-- comment`,
  'Ampersand &amp; &lt;b&gt;',
];

for (const name of NASTY) {
  test(`MERCHANT_NAME ${JSON.stringify(name)} survives both pages intact`, () =>
    withStack('A', async (s) => {
      const order = validOrder({ correlationId: 'page-check-1' });
      assert.equal((await call(s, 'POST', '/api/orders', order)).status, 201);
      for (const path of ['/', '/checkout/page-check-1']) {
        const r = await call(s, 'GET', path);
        assert.equal(r.status, 200);
        assert.deepEqual(readConfig(r.text), { merchantName: name, testMode: true }, path);
        assert.ok(r.text.trimEnd().endsWith('</html>'), `${path} is still one whole document`);
        assert.ok(!r.text.includes('<script>window.pwned'), 'no injected script reaches the page');
        assert.ok(!r.text.includes('<!--APP_CONFIG-->'), 'placeholder was replaced');
        assert.ok(!r.text.includes('<!--QR_SVG-->'), 'placeholder was replaced');
        const raw = r.text.split('<script type="application/json" id="app-config">')[1].split('</script>')[0];
        assert.ok(!new RegExp(`[<>&${LS}${PS}]`).test(raw), 'the embedded JSON holds no raw <, >, & or line separators');
      }
      const checkout = await call(s, 'GET', '/checkout/page-check-1');
      assert.match(checkout.text, /<svg class="qr-svg"/, 'the QR is still rendered');
    }, { extraEnv: { MERCHANT_NAME: name } }));
}

test('the simulate endpoint is on only when AFTERDEV_TEST_MODE is exactly "1"', async () => {
  for (const [value, expected] of [['1', 200], [' 1', 404], ['1 ', 404], ['true', 404], ['0', 404], ['', 404]]) {
    await withStack('A', async (s) => {
      const order = validOrder({ correlationId: 'mode-check-1' });
      assert.equal((await call(s, 'POST', '/api/orders', order)).status, 201);
      const r = await call(s, 'POST', '/api/checkout/mode-check-1/test-confirm', {});
      assert.equal(r.status, expected, `AFTERDEV_TEST_MODE=${JSON.stringify(value)}`);
      if (expected === 404) {
        assert.equal(s.sinks.client.messages.length, 0, 'nothing is sent when test mode is off');
        assert.equal(s.sinks.pay.requests.length, 0);
      }
      const page = readConfig((await call(s, 'GET', '/')).text);
      assert.equal(page.testMode, expected === 200);
    }, { testMode: value });
  }
});

test('a bill link that matches no order answers 404 with the page that explains it; a real bill answers 200', () =>
  withStack('B', async (s) => {
    const missing = await fetch(`${s.baseUrl}/checkout/no-such-bill-0001`);
    assert.equal(missing.status, 404);
    assert.match(missing.headers.get('content-type'), /html/);
    assert.match(await missing.text(), /id="chit"/);
    const order = validOrder();
    assert.equal((await call(s, 'POST', '/api/orders', order)).status, 201);
    assert.equal((await fetch(`${s.baseUrl}/checkout/${order.correlationId}`)).status, 200);
  }));
