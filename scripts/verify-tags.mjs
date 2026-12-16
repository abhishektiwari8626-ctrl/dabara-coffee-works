// Runs the A-D verification matrix against the working tree and against any git refs you name.
// Usage:
//   npm run verify:tags                 verify the working tree
//   npm run verify:tags -- v1.0 main    verify each ref in a temporary export
//   npm run verify:tags -- --all-tags   verify every tag in the repository
// Exit code 0 means the working tree (or every named ref) matched the clean expectations; 1 means it differed;
// 2 means the check could not run (for example, no Chrome, Edge or Chromium is installed: the rendered-QR
// check is never skipped silently).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runMatrix, diffAgainstClean, browserAvailable } from '../tests/harness/index.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });

let refs = args.filter((a) => !a.startsWith('--'));
if (args.includes('--all-tags')) refs.push(...git('tag', '--list').stdout.split('\n').filter(Boolean));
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

if (!browserAvailable()) {
  console.error('verify:tags needs Chrome, Edge or Chromium to decode the rendered QR code, and none was found.\nInstall one, or point CHROME_PATH at an executable. Nothing has been checked.');
  process.exit(2);
}

let failed = false;
for (const ref of refs) {
  const dir = ref ? exportRef(ref) : root;
  try {
    const result = await runMatrix(dir, { observeMs: 1500 });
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
