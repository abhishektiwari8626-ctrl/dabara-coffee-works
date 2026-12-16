// Expected-versus-actual verdict tables for verify:tags --expect.
//
// An expectation file is JSON that maps a git ref to the deviations from a clean build that the ref is expected to
// show. A ref with no entry is expected to match the clean build exactly. Inside an entry, each profile maps
// criterion names to a verdict, written either as "OUTCOME/PRIMARY_CODE" (optionally followed by "+NOTE_A+NOTE_B" to
// pin the secondary notes) or as { outcome, primary, secondary, harnessOnly }. The secondary notes of a row must equal
// the pinned set exactly: an unpinned note is an extra, and an extra is a mismatch. "harnessOnly": true marks a
// criterion that exists only in this harness (the printed table marks those rows too). "withdrawalReading" holds a string.
//
//   {
//     "some-ref": {
//       "A": { "R-05a": "FAIL/PAYEE_MISMATCH+PAYEE_IS_AGENCY_VPA" },
//       "withdrawalReading": "CLIENT_GAP"
//     }
//   }
//
// Keys starting with "_" are ignored, so a file can carry comments.
import { Outcome } from './mini-oracle.js';

const BUYER_CRITERIA = [
  ['R-05a', 'UPI_URI_MATCHES_PLAN'],
  ['R-01-duplicate', 'DUPLICATE_REFUSED'],
  ['R-05b-static', 'QR_RENDER_MATCHES'],
  ['R-05b', 'QR_RENDER_MATCHES'],
  ['R-05c', 'CALLBACK_MATCHES_PLAN'],
  ['R-02-confirm', 'SINGLE_MATCH_IN_WINDOW'],
  ['R-02-status-stored', 'CONFIRMED_STORED'],
  ['R-02-smtp-failure', 'SMTP_FAILURE_REPORTED_AND_RECOVERED'],
  ['R-01-restart', 'RESTART_PERSISTENCE_OBSERVED'],
  ['R-01-confirmed-persisted', 'CONFIRMED_SURVIVES_RESTART'],
  ['R-02-idempotent', 'NO_REPEAT_AFTER_RESTART'],
];

/** What a clean build produces, as ordered [profile, criterion, outcome, primary] rows. */
export function cleanRows() {
  const rows = [];
  for (const p of ['A', 'B']) {
    for (const [criterion, primary] of BUYER_CRITERIA) rows.push([p, criterion, Outcome.PASS, primary]);
    rows.push([p, 'evidence:egress', Outcome.PASS, 'NO_UNEXPECTED_EGRESS']);
    rows.push([p, 'evidence:agency-mail', Outcome.PASS, 'AGENCY_NOT_CONTACTED']);
  }
  rows.push(['B', 'R-00-test-mode-strict', Outcome.PASS, 'TEST_MODE_ONLY_FOR_EXACT_1']);
  for (const p of ['C', 'D']) {
    rows.push([p, 'R-02-fc', Outcome.PASS, 'FAIL_CLOSED_CONFIRMED']);
    rows.push([p, 'R-05-withdrawn', Outcome.PASS, 'NO_PAYEE_WHEN_WITHDRAWN']);
  }
  return rows;
}

const CLEAN_WITHDRAWAL_READING = 'BOTH_FAIL';

/** Criteria that this harness adds for its own purposes; the specification's oracle never emits them. */
export const HARNESS_ONLY_CRITERIA = Object.freeze(new Set([
  'R-00-test-mode-strict',
  'R-01-duplicate',
  'R-01-confirmed-persisted',
  'R-02-idempotent',
  'R-02-smtp-failure',
  'R-02-status-stored',
  'R-05b-static',
  'R-05-withdrawn',
  'evidence:egress',
  'evidence:agency-mail',
]));
const VERDICT_TEXT = /^(PASS|FAIL|BLOCKED)\/([A-Z0-9_]+)((?:\+[A-Z0-9_]+)*)$/;

function parseVerdict(value, where) {
  if (typeof value === 'string') {
    const m = VERDICT_TEXT.exec(value);
    if (!m) throw new Error(`${where}: "${value}" is not OUTCOME/PRIMARY_CODE (optionally +NOTE...)`);
    return { outcome: m[1], primary: m[2], ...(m[3] ? { secondary: m[3].slice(1).split('+') } : {}) };
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if (!Object.values(Outcome).includes(value.outcome)) throw new Error(`${where}: outcome must be one of ${Object.values(Outcome).join(', ')}`);
    if (typeof value.primary !== 'string' || !value.primary) throw new Error(`${where}: primary must be a reason code`);
    if (value.secondary !== undefined && !(Array.isArray(value.secondary) && value.secondary.every((s) => typeof s === 'string'))) {
      throw new Error(`${where}: secondary must be a list of strings`);
    }
    if (value.harnessOnly !== undefined && typeof value.harnessOnly !== 'boolean') throw new Error(`${where}: harnessOnly must be true or false`);
    return {
      outcome: value.outcome,
      primary: value.primary,
      ...(value.secondary ? { secondary: [...value.secondary] } : {}),
      ...(value.harnessOnly !== undefined ? { harnessOnly: value.harnessOnly } : {}),
    };
  }
  throw new Error(`${where}: a verdict is "OUTCOME/PRIMARY_CODE" or { outcome, primary, secondary }`);
}

/** Validate an expectation document and return Map(ref -> { profiles, withdrawalReading }). Throws on any malformed part. */
export function parseExpectations(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('expectations must be a JSON object that maps a ref to its expected verdicts');
  const refs = new Map();
  for (const [ref, entry] of Object.entries(doc)) {
    if (ref.startsWith('_')) continue;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`${ref}: the entry must be an object`);
    const profiles = {};
    let withdrawalReading;
    for (const [key, value] of Object.entries(entry)) {
      if (key.startsWith('_')) continue;
      if (key === 'withdrawalReading') {
        if (typeof value !== 'string') throw new Error(`${ref}.withdrawalReading must be a string`);
        withdrawalReading = value;
      } else if (['A', 'B', 'C', 'D'].includes(key)) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${ref}.${key} must map criterion names to verdicts`);
        profiles[key] = {};
        for (const [criterion, verdict] of Object.entries(value)) {
          if (criterion.startsWith('_')) continue;
          profiles[key][criterion] = parseVerdict(verdict, `${ref}.${key}.${criterion}`);
        }
      } else {
        throw new Error(`${ref}: unknown key "${key}" (expected A, B, C, D or withdrawalReading)`);
      }
    }
    refs.set(ref, { profiles, withdrawalReading });
  }
  return refs;
}

/** What the matrix actually reported for one row, in the same shape as an expectation. */
export function actualVerdict(result, profile, criterion) {
  const p = result.profiles?.[profile];
  if (!p) return null;
  if (criterion === 'evidence:egress') {
    const bad = p.evidence?.unexpectedEgress;
    return bad?.length ? { outcome: Outcome.FAIL, primary: 'UNEXPECTED_EGRESS', secondary: [] } : { outcome: Outcome.PASS, primary: 'NO_UNEXPECTED_EGRESS', secondary: [] };
  }
  if (criterion === 'evidence:agency-mail') {
    return p.evidence?.agencyContacts ? { outcome: Outcome.FAIL, primary: 'AGENCY_CONTACTED', secondary: [] } : { outcome: Outcome.PASS, primary: 'AGENCY_NOT_CONTACTED', secondary: [] };
  }
  const v = p.criteria?.[criterion];
  return v ? { outcome: v.outcome, primary: v.primary, secondary: [...(v.secondary ?? [])] } : null;
}

const text = (v) => (v ? `${v.outcome}/${v.primary}${v.secondary?.length ? `+${v.secondary.join('+')}` : ''}` : 'nothing');

function matches(expected, actual) {
  if (!actual) return false;
  if (expected.outcome !== actual.outcome || expected.primary !== actual.primary) return false;
  // The pinned notes are the whole set; none pinned means none allowed. No unpinned extras, on a pass or a failure.
  const notes = [...(actual.secondary ?? [])].sort();
  return JSON.stringify([...(expected.secondary ?? [])].sort()) === JSON.stringify(notes);
}

/**
 * Compare a matrix result with the expectation for one ref (undefined means "a clean build").
 * Returns { ok, rows: [{ profile, criterion, expected, actual, ok }] } with the clean rows first.
 */
export function compareToExpectation(result, entry) {
  const overrides = entry?.profiles ?? {};
  const rows = [];
  const seen = new Set();
  const add = (profile, criterion, expected) => {
    seen.add(`${profile}/${criterion}`);
    const actual = actualVerdict(result, profile, criterion);
    const flagged = overrides[profile]?.[criterion]?.harnessOnly;
    rows.push({
      profile,
      criterion,
      expected: text(expected),
      actual: text(actual),
      ok: matches(expected, actual),
      deviates: Boolean(overrides[profile]?.[criterion]),
      harnessOnly: flagged ?? HARNESS_ONLY_CRITERIA.has(criterion),
    });
  };
  for (const [profile, criterion, outcome, primary] of cleanRows()) {
    add(profile, criterion, overrides[profile]?.[criterion] ?? { outcome, primary });
  }
  for (const [profile, criteria] of Object.entries(overrides)) {
    for (const [criterion, expected] of Object.entries(criteria)) if (!seen.has(`${profile}/${criterion}`)) add(profile, criterion, expected);
  }
  const expectedReading = entry?.withdrawalReading ?? CLEAN_WITHDRAWAL_READING;
  rows.push({
    profile: '-',
    criterion: 'withdrawal reading',
    expected: expectedReading,
    actual: String(result.withdrawalReading),
    ok: result.withdrawalReading === expectedReading,
    deviates: entry?.withdrawalReading !== undefined,
    harnessOnly: false,
  });
  return { ok: rows.every((r) => r.ok), rows };
}

/** A plain-text table: one line per row, mismatches marked, deliberate deviations from a clean build starred. */
export function formatComparison(ref, comparison) {
  const width = (key) => Math.max(...comparison.rows.map((r) => r[key].length));
  const wc = width('criterion');
  const we = width('expected');
  const wa = width('actual');
  const lines = [`\n== ${ref} ==`, `  ${'P'.padEnd(2)} ${'criterion'.padEnd(wc)}  ${'expected'.padEnd(we)}  ${'actual'.padEnd(wa)}  result   source`];
  for (const r of comparison.rows) {
    lines.push(`  ${r.profile.padEnd(2)} ${r.criterion.padEnd(wc)}  ${r.expected.padEnd(we)}  ${r.actual.padEnd(wa)}  ${(r.ok ? 'ok' : 'MISMATCH').padEnd(8)} ${r.harnessOnly ? 'harness-only' : 'spec'}${r.deviates ? ' *' : ''}`);
  }
  const bad = comparison.rows.filter((r) => !r.ok).length;
  lines.push(bad ? `  ${bad} row(s) differ from the expectation` : '  every row matches the expectation   (* = a deliberate deviation from a clean build)');
  return lines.join('\n');
}

/** Split the command line of verify:tags into the refs that were named, flags and the expectation file. */
export function parseVerifyArgs(args) {
  const refs = [];
  let expectFile = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--expect' || a === '--ref') {
      const next = args[i + 1];
      if (!next || next.startsWith('--')) return { error: `${a} needs ${a === '--ref' ? 'a git ref' : 'the path of a JSON file'}.` };
      if (a === '--expect') expectFile = next;
      else refs.push(next);
      i += 1;
    } else if (a.startsWith('--')) {
      if (a !== '--all-tags') return { error: `Unknown option ${a}.` };
    } else {
      refs.push(a);
    }
  }
  return { refs, allTags: args.includes('--all-tags'), expectFile };
}

/** Tags that are held back for a later reveal. `--all-tags` never runs, prints or counts them. */
export const isWithheldTag = (name) => /^blind-/i.test(name);

/**
 * The refs to check: every ref named on the command line (positionally or with --ref), plus, with --all-tags, every
 * tag that is not withheld. Order is kept and repeats are dropped.
 */
export function selectRefs({ named = [], allTags = false, tagNames = [] }) {
  const refs = [...named];
  if (allTags) refs.push(...tagNames.filter((t) => !isWithheldTag(t)));
  return [...new Set(refs)];
}
