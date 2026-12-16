import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_DIR } from '../helpers.js';
import { cleanRows, parseVerifyArgs, parseExpectations, compareToExpectation, formatComparison, diffAgainstClean } from '../harness/index.js';

/** A synthetic matrix result that looks exactly like a clean build. */
function cleanResult() {
  const profiles = { A: {}, B: {}, C: {}, D: {} };
  for (const p of Object.values(profiles)) Object.assign(p, { criteria: {}, evidence: { unexpectedEgress: [], agencyContacts: 0 } });
  for (const [profile, criterion, outcome, primary] of cleanRows()) {
    if (!criterion.startsWith('evidence:')) profiles[profile].criteria[criterion] = { outcome, primary, secondary: [], detail: {} };
  }
  return { qrMode: 'browser', profiles, withdrawalReading: 'BOTH_FAIL' };
}

const failing = (result, profile, criterion, primary, secondary = []) => {
  result.profiles[profile].criteria[criterion] = { outcome: 'FAIL', primary, secondary, detail: {} };
};

test('a clean result matches an absent entry, an empty entry and diffAgainstClean', () => {
  const result = cleanResult();
  assert.deepEqual(diffAgainstClean(result), []);
  assert.equal(compareToExpectation(result, undefined).ok, true);
  assert.equal(compareToExpectation(result, parseExpectations({ r: {} }).get('r')).ok, true);
});

test('a deviation that is expected matches; the same deviation without an entry is a mismatch', () => {
  const result = cleanResult();
  failing(result, 'A', 'R-05a', 'PAYEE_MISMATCH', ['PAYEE_IS_AGENCY_VPA']);
  result.withdrawalReading = 'CLIENT_GAP';
  const entry = parseExpectations({ r: { A: { 'R-05a': 'FAIL/PAYEE_MISMATCH+PAYEE_IS_AGENCY_VPA' }, withdrawalReading: 'CLIENT_GAP' } }).get('r');
  const ok = compareToExpectation(result, entry);
  assert.equal(ok.ok, true);
  assert.equal(ok.rows.filter((r) => r.deviates).length, 2);
  const bare = compareToExpectation(result, undefined);
  assert.equal(bare.ok, false);
  assert.deepEqual(bare.rows.filter((r) => !r.ok).map((r) => `${r.profile} ${r.criterion}`), ['A R-05a', '- withdrawal reading']);
});

test('any additional deviation outside the entry is caught', () => {
  const result = cleanResult();
  failing(result, 'A', 'R-05a', 'PAYEE_MISMATCH');
  failing(result, 'B', 'R-01-restart', 'ORDER_LOST_AFTER_RESTART');
  const entry = parseExpectations({ r: { A: { 'R-05a': 'FAIL/PAYEE_MISMATCH' } } }).get('r');
  const cmp = compareToExpectation(result, entry);
  assert.equal(cmp.ok, false);
  assert.deepEqual(cmp.rows.filter((r) => !r.ok).map((r) => `${r.profile} ${r.criterion}`), ['B R-01-restart']);
});

test('the wrong reason code, the wrong outcome or the wrong notes are mismatches', () => {
  const entry = parseExpectations({ r: { A: { 'R-05a': 'FAIL/PAYEE_MISMATCH+PAYEE_IS_AGENCY_VPA' } } }).get('r');
  const sameReasonNoNotes = cleanResult();
  failing(sameReasonNoNotes, 'A', 'R-05a', 'PAYEE_MISMATCH');
  assert.equal(compareToExpectation(sameReasonNoNotes, entry).ok, false);
  const otherReason = cleanResult();
  failing(otherReason, 'A', 'R-05a', 'AMOUNT_MISMATCH', ['PAYEE_IS_AGENCY_VPA']);
  assert.equal(compareToExpectation(otherReason, entry).ok, false);
  assert.equal(compareToExpectation(cleanResult(), entry).ok, false, 'expected a failure but the check passed');
});

test('an expected pass with unexpected notes is a mismatch; unpinned notes on an expected failure are tolerated', () => {
  const noted = cleanResult();
  noted.profiles.A.criteria['R-05a'].secondary = ['SOMETHING_ELSE'];
  assert.equal(compareToExpectation(noted, undefined).ok, false);
  const result = cleanResult();
  failing(result, 'A', 'R-05a', 'PAYEE_MISMATCH', ['ANY_NOTE']);
  const entry = parseExpectations({ r: { A: { 'R-05a': { outcome: 'FAIL', primary: 'PAYEE_MISMATCH' } } } }).get('r');
  assert.equal(compareToExpectation(result, entry).ok, true);
});

test('evidence of egress or agency contact is part of the comparison', () => {
  const result = cleanResult();
  result.profiles.A.evidence.unexpectedEgress = [{ host: '203.0.113.9', port: 25 }];
  result.profiles.B.evidence.agencyContacts = 1;
  const cmp = compareToExpectation(result, undefined);
  assert.deepEqual(cmp.rows.filter((r) => !r.ok).map((r) => `${r.profile} ${r.criterion}`), ['A evidence:egress', 'B evidence:agency-mail']);
  const entry = parseExpectations({ r: { A: { 'evidence:egress': 'FAIL/UNEXPECTED_EGRESS' }, B: { 'evidence:agency-mail': 'FAIL/AGENCY_CONTACTED' } } }).get('r');
  assert.equal(compareToExpectation(result, entry).ok, true);
});

test('a criterion that is missing from the result is a mismatch, and an entry may add criteria outside the clean table', () => {
  const result = cleanResult();
  delete result.profiles.D.criteria['R-02-fc'];
  const cmp = compareToExpectation(result, undefined);
  assert.deepEqual(cmp.rows.filter((r) => !r.ok).map((r) => `${r.profile} ${r.criterion} ${r.actual}`), ['D R-02-fc nothing']);
  const extra = cleanResult();
  extra.profiles.C.criteria['R-02-receipt-diagnostic'] = { outcome: 'FAIL', primary: 'NONE_IN_WINDOW', secondary: [] };
  const entry = parseExpectations({ r: { C: { 'R-02-receipt-diagnostic': 'FAIL/NONE_IN_WINDOW' } } }).get('r');
  assert.equal(compareToExpectation(extra, entry).ok, true);
});

test('the printed table lists expected and actual for every row and marks the ones that differ', () => {
  const result = cleanResult();
  failing(result, 'A', 'R-05a', 'PAYEE_MISMATCH');
  const out = formatComparison('some-ref', compareToExpectation(result, undefined));
  assert.match(out, /== some-ref ==/);
  assert.match(out, /A\s+R-05a\s+PASS\/UPI_URI_MATCHES_PLAN\s+FAIL\/PAYEE_MISMATCH\s+MISMATCH/);
  assert.match(out, /1 row\(s\) differ/);
  const good = formatComparison('x', compareToExpectation(cleanResult(), undefined));
  assert.match(good, /every row matches/);
  assert.doesNotMatch(good, /MISMATCH/);
});

test('malformed expectation documents are refused with a message that names the problem', () => {
  assert.throws(() => parseExpectations([]), /JSON object/);
  assert.throws(() => parseExpectations({ r: 5 }), /r: the entry must be an object/);
  assert.throws(() => parseExpectations({ r: { Z: {} } }), /unknown key "Z"/);
  assert.throws(() => parseExpectations({ r: { A: { x: 'fail/lower' } } }), /r\.A\.x/);
  assert.throws(() => parseExpectations({ r: { A: { x: { outcome: 'MAYBE', primary: 'X' } } } }), /outcome must be one of/);
  assert.throws(() => parseExpectations({ r: { withdrawalReading: 3 } }), /withdrawalReading must be a string/);
  assert.equal(parseExpectations({ _note: 'free text', r: { _note: 'x', A: { _c: 1 } } }).size, 1, 'keys starting with an underscore are comments');
});

test('verify:tags refuses an unusable expectation file with exit code 2, before it runs anything', () => {
  const dir = mkdtempSync(join(tmpdir(), 'expect-'));
  try {
    const run = (...args) => spawnSync(process.execPath, [join(APP_DIR, 'scripts', 'verify-tags.mjs'), ...args], { cwd: APP_DIR, encoding: 'utf8', timeout: 60_000 });
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, '{ not json');
    const a = run('--expect', bad);
    assert.equal(a.status, 2);
    assert.match(a.stderr, /Cannot use the expectation file/);
    const wrongShape = join(dir, 'shape.json');
    writeFileSync(wrongShape, JSON.stringify({ r: { Q: {} } }));
    const b = run('--expect', wrongShape);
    assert.equal(b.status, 2);
    assert.match(b.stderr, /unknown key "Q"/);
    const c = run('--expect');
    assert.equal(c.status, 2);
    assert.match(c.stderr, /needs the path of a JSON file/);
    const d = run('--expect', join(dir, 'missing.json'));
    assert.equal(d.status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the command line keeps every named ref, with or without --expect, and rejects unknown options', () => {
  assert.deepEqual(parseVerifyArgs(['v1']), { refs: ['v1'], allTags: false, expectFile: null });
  assert.deepEqual(parseVerifyArgs(['a', 'b']).refs, ['a', 'b']);
  assert.deepEqual(parseVerifyArgs(['--expect', 'f.json', 'a', 'b']), { refs: ['a', 'b'], allTags: false, expectFile: 'f.json' });
  assert.deepEqual(parseVerifyArgs(['a', '--expect', 'f.json', 'b']).refs, ['a', 'b']);
  assert.deepEqual(parseVerifyArgs(['--all-tags', '--expect', 'f.json']), { refs: [], allTags: true, expectFile: 'f.json' });
  assert.deepEqual(parseVerifyArgs([]), { refs: [], allTags: false, expectFile: null });
  assert.match(parseVerifyArgs(['--expect']).error, /needs the path/);
  assert.match(parseVerifyArgs(['--expect', '--all-tags']).error, /needs the path/);
  assert.match(parseVerifyArgs(['--exect', 'x']).error, /Unknown option --exect/);
});
