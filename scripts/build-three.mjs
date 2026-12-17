// Rebuilds public/vendor/three/three.bundle.js from scripts/three-entry.js (tree-shaken, minified ES module).
// Usage: npm run build:three   (needs the dev dependencies; the shop itself never runs this)
import { build } from 'esbuild';
import { copyFileSync, readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(readFileSync(join(root, 'node_modules/three/package.json'), 'utf8')).version;
const outfile = join(root, 'public/vendor/three/three.bundle.js');

await build({
  entryPoints: [join(root, 'scripts/three-entry.js')],
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'es2020',
  legalComments: 'none',
  banner: { js: `/* three.js r${version} (MIT, see LICENSE), tree-shaken for the pull scene. Built by scripts/build-three.mjs. */` },
  outfile,
});
copyFileSync(join(root, 'node_modules/three/LICENSE'), join(root, 'public/vendor/three/LICENSE'));
const bytes = readFileSync(outfile);
console.log(`three r${version}: ${(statSync(outfile).size / 1024).toFixed(0)} KB, ${(gzipSync(bytes).length / 1024).toFixed(0)} KB gzipped`);
