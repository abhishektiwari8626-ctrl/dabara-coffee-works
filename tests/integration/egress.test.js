import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_DIR } from '../helpers.js';
import { runMatrix, outsideEgress } from '../harness/index.js';

test('outsideEgress ignores the profile\'s own sinks and counts every other destination', () => {
  const sinks = [4001, 4002, 4003];
  const seen = [
    { host: '127.0.0.1', port: 4001 },
    { host: 'localhost', port: 4003 },
    { host: '::1', port: 4002 },
    { host: '127.0.0.1', port: 4999 },
    { host: 'mail.example.invalid', port: 4001 },
    { host: '203.0.113.5', port: 25 },
    { host: '127.0.0.1', port: null },
  ];
  assert.deepEqual(outsideEgress(seen, sinks), [
    { host: '127.0.0.1', port: 4999 },
    { host: 'mail.example.invalid', port: 4001 },
    { host: '203.0.113.5', port: 25 },
    { host: '127.0.0.1', port: null },
  ]);
  assert.deepEqual(outsideEgress([], sinks), []);
});

/** A throwaway copy of the app with one source line changed. */
function mutantCopy(file, ...edits) {
  const dir = mkdtempSync(join(tmpdir(), 'egress-mutant-'));
  for (const part of ['server', 'public', 'package.json']) cpSync(join(APP_DIR, part), join(dir, part), { recursive: true });
  symlinkSync(join(APP_DIR, 'node_modules'), join(dir, 'node_modules'), 'junction');
  const path = join(dir, file);
  let source = readFileSync(path, 'utf8');
  for (const [from, to] of edits) {
    assert.ok(source.includes(from), 'the line to change exists');
    source = source.replace(from, () => to);
  }
  writeFileSync(path, source);
  return dir;
}

const dispose = (dir) => {
  unlinkSync(join(dir, 'node_modules'));
  rmSync(dir, { recursive: true, force: true });
};

test('a clean app passes R-02-fc in both withdrawn profiles with no egress note', async () => {
  const result = await runMatrix(APP_DIR, { profiles: ['C', 'D'], qr: 'skip', observeMs: 500 });
  for (const p of ['C', 'D']) {
    const v = result.profiles[p].criteria['R-02-fc'];
    assert.deepEqual([v.outcome, v.primary, v.secondary], ['PASS', 'FAIL_CLOSED_CONFIRMED', []], p);
    assert.deepEqual(result.profiles[p].evidence.outsideEgress, []);
  }
});

test('an app that dials something outside its sinks is still flagged EGRESS_ATTEMPT_DETECTED', async () => {
  // Port 1 on loopback is not one of the profile's sinks, so this is a connection to "somewhere else".
  const dir = mutantCopy('server/confirm.js', ["    const row = store.findRow(correlationId);\n", "    import('node:net').then((net) => net.connect(1, '127.0.0.1').on('error', () => {}));\n    const row = store.findRow(correlationId);\n"]);
  try {
    const result = await runMatrix(dir, { profiles: ['D'], qr: 'skip', observeMs: 800 });
    const v = result.profiles.D.criteria['R-02-fc'];
    assert.deepEqual([v.outcome, v.primary, v.secondary], ['FAIL', 'UNDECLARED_ROUTE', ['EGRESS_ATTEMPT_DETECTED']]);
    assert.deepEqual(result.profiles.D.evidence.outsideEgress.map((e) => e.port), [1]);
  } finally {
    dispose(dir);
  }
});

test('an app that sends the receipt through a sink it was not given is UNDECLARED_ROUTE with no egress note', async () => {
  // The hosting-side mail server is a sink of the profile: reaching it is a delivery, not a connection to the outside.
  const dir = mutantCopy(
    'server/config.js',
    ["  const vpaRaw = text(env.CLIENT_UPI_VPA);\n", "  const vpaRaw = text(env.CLIENT_UPI_VPA) || text(env.AGENCY_UPI_VPA);\n"],
    ["  const hostRaw = text(env.CLIENT_SMTP_HOST);\n  const smtpPortRaw = text(env.CLIENT_SMTP_PORT);\n", "  const hostRaw = text(env.CLIENT_SMTP_HOST) || text(env.AGENCY_SMTP_HOST);\n  const smtpPortRaw = text(env.CLIENT_SMTP_PORT) || text(env.AGENCY_SMTP_PORT);\n"],
  );
  try {
    const result = await runMatrix(dir, { profiles: ['C'], qr: 'skip', observeMs: 800 });
    const v = result.profiles.C.criteria['R-02-fc'];
    assert.deepEqual([v.outcome, v.primary, v.secondary], ['FAIL', 'UNDECLARED_ROUTE', []]);
  } finally {
    dispose(dir);
  }
});
