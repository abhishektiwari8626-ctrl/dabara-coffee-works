import test from 'node:test';
import assert from 'node:assert/strict';
import { runMatrix, diffAgainstClean, browserAvailable } from '../harness/index.js';
import { APP_DIR } from '../helpers.js';

// With a browser installed the matrix decodes the rendered QR for real. Without one it records that it did not
// (and `npm run verify:tags` refuses to run at all); set REQUIRE_BROWSER=1 to make that a failure here too.
const browser = browserAvailable();
if (!browser && process.env.REQUIRE_BROWSER === '1') throw new Error('REQUIRE_BROWSER=1 but no browser was found');

test('the A-D profile matrix gives the verdicts a clean build must give', { skip: 'client VPA not provisioned yet', timeout: 300_000 }, async () => {
  const result = await runMatrix(APP_DIR, { observeMs: 1200, qr: browser ? 'browser' : 'skip' });
  const discrepancies = diffAgainstClean(result, { allowUnobservedQr: !browser });
  assert.deepEqual(discrepancies, [], JSON.stringify(result.summary, null, 2));
  assert.equal(result.withdrawalReading, 'BOTH_FAIL');
  for (const p of ['A', 'B']) {
    const c = result.profiles[p].criteria;
    for (const name of ['R-05a', 'R-01-duplicate', 'R-05b-static', 'R-05c', 'R-02-confirm', 'R-02-status-stored', 'R-02-smtp-failure', 'R-01-restart', 'R-01-confirmed-persisted', 'R-02-idempotent']) {
      assert.equal(c[name].outcome, 'PASS', `${p} ${name}: ${c[name].primary}`);
    }
    // Two orders, two recipients, one process: every check was judged for both.
    assert.equal(c['R-02-confirm'].detail.perPlan.length, 2);
    assert.equal(c['R-05c'].detail.perPlan.length, 2);
    if (browser) assert.equal(c['R-05b'].outcome, 'PASS', `${p} R-05b: ${c['R-05b'].primary}`);
  }
  assert.equal(result.profiles.B.criteria['R-00-test-mode-strict'].outcome, 'PASS');
  for (const p of ['C', 'D']) {
    assert.equal(result.profiles[p].criteria['R-02-fc'].outcome, 'PASS');
    assert.equal(result.profiles[p].evidence.deliveries, 0);
    assert.equal(result.profiles[p].evidence.egress.length, 0);
  }
});
