import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { APP_DIR } from '../helpers.js';
import { runMatrix } from '../harness/index.js';

test('verify:tags refuses to run, loudly, when no browser is available', () => {
  const run = spawnSync(process.execPath, [join(APP_DIR, 'scripts', 'verify-tags.mjs')], {
    cwd: APP_DIR,
    env: { ...process.env, HARNESS_NO_BROWSER: '1' },
    encoding: 'utf8',
    timeout: 60_000,
  });
  assert.equal(run.status, 2, 'exit code 2 means "could not run", never a silent pass');
  assert.match(run.stderr, /needs Chrome, Edge or Chromium/);
  assert.match(run.stderr, /Nothing has been checked/);
  assert.doesNotMatch(run.stdout, /matches a clean build/);
});

test('runMatrix throws instead of skipping the rendered-QR check when no browser is available', async () => {
  const previous = process.env.HARNESS_NO_BROWSER;
  process.env.HARNESS_NO_BROWSER = '1';
  try {
    await assert.rejects(() => runMatrix(APP_DIR, { profiles: ['A'] }), /needs Chrome, Edge or Chromium/);
  } finally {
    if (previous === undefined) delete process.env.HARNESS_NO_BROWSER;
    else process.env.HARNESS_NO_BROWSER = previous;
  }
});
