/**
 * three.js を「ギャラリーで使っている機能だけ」の軽量ESMにまとめ直すスクリプト（任意）。
 * js/gallery/*.js・js/effects/*.js 内の THREE.xxx と three からの名前付きimportを自動で集計します。
 *
 * 使い方（Node.js 18+）:
 *   npm i --no-save three@0.187.0 esbuild
 *   node tools/build-vendor.mjs
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcDirs = ['js/gallery', 'js/effects'].map((d) => join(root, d));
const ADDONS = {
  RoundedBoxGeometry: 'three/addons/geometries/RoundedBoxGeometry.js',
  RoomEnvironment: 'three/addons/environments/RoomEnvironment.js',
};
const names = new Set();
const addons = new Set();
for (const f of srcDirs.flatMap((d) => readdirSync(d).filter((f) => f.endsWith('.js')).map((f) => join(d, f)))) {
  const code = readFileSync(f, 'utf8');
  for (const m of code.matchAll(/THREE\.([A-Za-z0-9_]+)/g)) names.add(m[1]);
  for (const m of code.matchAll(/import\s*\{([^}]+)\}\s*from\s*'three'/g)) {
    m[1].split(',').map((s) => s.trim()).filter(Boolean).forEach((n) => (ADDONS[n] ? addons.add(n) : names.add(n)));
  }
}
const lines = [`export { ${[...names].sort().join(', ')} } from 'three';`];
addons.forEach((n) => lines.push(`export { ${n} } from '${ADDONS[n]}';`));
const tmp = join(root, 'tools/.three-entry.js');
writeFileSync(tmp, lines.join('\n'));
mkdirSync(join(root, 'js/vendor'), { recursive: true });
await build({
  entryPoints: [tmp],
  bundle: true,
  format: 'esm',
  minify: true,
  legalComments: 'eof',
  outfile: join(root, 'js/vendor/three.module.min.js'),
  nodePaths: [join(root, 'node_modules')],
});
console.log(`three.module.min.js: ${names.size} exports + ${addons.size} addons`);
