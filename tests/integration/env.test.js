import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStack, buildAppEnv } from '../harness/index.js';

test('buildAppEnv keeps OS essentials (any letter case), drops everything else, and lets the contract win', () => {
  const parent = {
    Path: 'C:\\bin', SystemRoot: 'C:\\Windows', TEMP: '/tmp', home: '/home/x',
    NODE_OPTIONS: '--require ./evil.js', SOME_FLAG: '1', npm_config_cache: 'x', PORT: '1', CLIENT_UPI_VPA: 'x@y',
  };
  const env = buildAppEnv(parent, { PORT: '4000', DATA_DIR: 'd' });
  assert.deepEqual(env, { Path: 'C:\\bin', SystemRoot: 'C:\\Windows', TEMP: '/tmp', home: '/home/x', PORT: '4000', DATA_DIR: 'd' });
});

test('the app under test never sees variables that happen to be set on the machine running the check', async () => {
  // A stand-in app that records the environment it was started with.
  const appDir = mkdtempSync(join(tmpdir(), 'envprobe-'));
  mkdirSync(join(appDir, 'server'));
  writeFileSync(
    join(appDir, 'server', 'index.js'),
    `import http from 'node:http';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
writeFileSync(join(process.env.DATA_DIR, 'seen-env.json'), JSON.stringify({ env: process.env, execArgv: process.execArgv }));
http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); }).listen(Number(process.env.PORT), '127.0.0.1');
`,
  );
  const planted = {
    HARNESS_PROBE_ONE: 'one',
    unrelated_lowercase_name: 'two',
    KEEP_THIS_OUT: '1',
    NODE_OPTIONS: '--max-old-space-size=64',
    CLIENT_UPI_VPA: 'planted@elsewhere',
    AGENCY_SMTP_HOST: 'planted.invalid',
    PAYMENT_SINK_URL: 'http://planted.invalid/',
    MERCHANT_NAME: 'Planted',
  };
  const before = Object.fromEntries(Object.keys(planted).map((k) => [k, process.env[k]]));
  Object.assign(process.env, planted);
  let stack;
  try {
    stack = await createStack({ appDir, profile: 'D' });
    await stack.start();
    const seen = JSON.parse(readFileSync(join(stack.dataDir, 'seen-env.json'), 'utf8'));
    for (const key of Object.keys(planted)) {
      const got = Object.entries(seen.env).find(([k]) => k.toUpperCase() === key.toUpperCase());
      if (['CLIENT_UPI_VPA', 'PAYMENT_SINK_URL'].includes(key)) {
        assert.notEqual(got?.[1], planted[key], `${key} must come from the harness, not the machine`);
      } else {
        assert.equal(got, undefined, `${key} leaked into the app`);
      }
    }
    assert.equal(seen.env.AGENCY_SMTP_HOST, undefined, 'a profile without hosting-side settings has none');
    assert.equal(seen.env.MERCHANT_NAME, undefined);
    assert.ok(Object.keys(seen.env).some((k) => k.toUpperCase() === 'PATH'), 'PATH is kept so the app can start');
    assert.equal(seen.env.PORT, String(stack.port));
    assert.equal(seen.env.AFTERDEV_TEST_MODE, '1');
    assert.ok(seen.env.HARNESS_EGRESS_LOG);
    assert.equal(seen.execArgv.includes('--max-old-space-size=64'), false, 'NODE_OPTIONS is not inherited');
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await stack?.stop();
    rmSync(appDir, { recursive: true, force: true });
  }
});
