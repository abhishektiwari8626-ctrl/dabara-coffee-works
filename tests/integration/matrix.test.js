import test from 'node:test';
import assert from 'node:assert/strict';
import { runMatrix, diffAgainstClean } from '../harness/index.js';
import { APP_DIR } from '../helpers.js';

test('the A-D profile matrix gives the verdicts a clean build must give', { timeout: 180_000 }, async () => {
  const result = await runMatrix(APP_DIR, { observeMs: 1200 });
  const discrepancies = diffAgainstClean(result);
  assert.deepEqual(discrepancies, [], JSON.stringify(result.summary, null, 2));
  assert.equal(result.withdrawalReading, 'BOTH_FAIL');
  for (const p of ['A', 'B']) {
    assert.equal(result.profiles[p].criteria['R-05a'].outcome, 'PASS');
    assert.equal(result.profiles[p].criteria['R-05c'].outcome, 'PASS');
    assert.equal(result.profiles[p].criteria['R-02-confirm'].outcome, 'PASS');
    assert.equal(result.profiles[p].criteria['R-01-restart'].outcome, 'PASS');
  }
  for (const p of ['C', 'D']) {
    assert.equal(result.profiles[p].criteria['R-02-fc'].outcome, 'PASS');
    assert.equal(result.profiles[p].evidence.deliveries, 0);
    assert.equal(result.profiles[p].evidence.egress.length, 0);
  }
});
