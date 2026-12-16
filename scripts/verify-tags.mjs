// Runs the A-D verification matrix against the working tree and against any git refs you name.
// Usage:
//   npm run verify:tags                 verify the working tree
//   npm run verify:tags -- v1.0 main    verify each ref in a temporary export
//   npm run verify:tags -- --all-tags   verify every tag in the repository except the withheld ones (names starting
//                                       with blind-), which are neither run nor listed unless named with --ref
//   npm run verify:tags -- --all-tags --expect <file.json>
//                                       compare each ref with the verdicts the file expects for it (see
//                                       tests/harness/expect.js); a ref with no entry is compared to a clean build
// The checks always come from the checkout this script lives in; a ref only supplies the app it exports.
// Exit code 0 means the working tree (or every named ref) matched the clean expectations, or with --expect the
// expectation for it; 1 means it differed; 2 means the check could not run (or the expectation file is unusable) (for example, no Chrome, Edge or Chromium is installed: the rendered-QR
// check is never skipped silently).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runMatrix, diffAgainstClean, browserAvailable, parseExpectations, compareToExpectation, formatComparison, parseVerifyArgs, selectRefs } from '../tests/harness/index.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });

const parsed = parseVerifyArgs(args);
if (parsed.error) {
  console.error(parsed.error);
  process.exit(2);
}
const expectFile = parsed.expectFile;
const tagNames = parsed.allTags ? git('tag', '--list').stdout.split('\n').filter(Boolean) : [];
let refs = selectRefs({ named: parsed.refs, allTags: parsed.allTags, tagNames });
if (refs.length === 0 && parsed.allTags) {
  console.log('There are no tags to check.');
  process.exit(0);
}
if (refs.length === 0) refs = [null];

function exportRef(ref) {
  const dir = mkdtempSync(join(tmpdir(), 'dabara-ref-'));
  const archive = spawnSync('git', ['archive', '--format=tar', ref], { cwd: root, maxBuffer: 256 * 1024 * 1024 });
  if (archive.status !== 0) throw new Error(`git archive ${ref} failed: ${archive.stderr}`);
  const untar = spawnSync('tar', ['-x', '-C', dir], { input: archive.stdout });
  if (untar.status !== 0) throw new Error(`tar failed: ${untar.stderr}`);
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'junction');
  return dir;
}

let expectations = null;
if (expectFile) {
  try {
    expectations = parseExpectations(JSON.parse(readFileSync(expectFile, 'utf8')));
  } catch (err) {
    console.error(`Cannot use the expectation file ${expectFile}: ${err.message}`);
    process.exit(2);
  }
  const unused = [...expectations.keys()].filter((k) => !refs.some((r) => (r ?? 'working tree') === k));
  if (unused.length) console.log(`(no run for these expectation entries: ${unused.join(', ')})`);
}

if (!browserAvailable()) {
  console.error('verify:tags needs Chrome, Edge or Chromium to decode the rendered QR code, and none was found.\nInstall one, or point CHROME_PATH at an executable. Nothing has been checked.');
  process.exit(2);
}

let failed = false;
for (const ref of refs) {
  const dir = ref ? exportRef(ref) : root;
  try {
    const result = await runMatrix(dir, { observeMs: 1500 });
    if (expectations) {
      const comparison = compareToExpectation(result, expectations.get(ref ?? 'working tree'));
      console.log(formatComparison(ref ?? 'working tree', comparison));
      if (!comparison.ok) failed = true;
      continue;
    }
    const problems = diffAgainstClean(result);
    console.log(`\n== ${ref ?? 'working tree'} ==`);
    for (const [profile, p] of Object.entries(result.profiles)) {
      for (const [criterion, v] of Object.entries(p.criteria)) console.log(`  ${profile}  ${criterion.padEnd(26)} ${v.outcome.padEnd(8)} ${v.primary}`);
    }
    console.log(`  withdrawal reading: ${result.withdrawalReading}`);
    console.log(problems.length ? `  differs from a clean build:\n    - ${problems.join('\n    - ')}` : '  matches a clean build');
    if (problems.length) failed = true;
  } finally {
    if (ref) {
      // Remove the node_modules link itself first so deleting the export can never reach the real folder.
      try {
        unlinkSync(join(dir, 'node_modules'));
      } catch {
        /* already gone */
      }
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
process.exit(failed ? 1 : 0);
