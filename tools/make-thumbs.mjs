/**
 * YouTubeのサムネイルをダウンロードし、軽量なWebP（960×540）に変換して
 * assets/thumbs/<作品ID>.webp に保存する補助スクリプト（任意）。
 *
 * 自サーバーにサムネイルを置くと：
 *  - WebGLテクスチャ化に必要なCORSの心配がなくなる
 *  - 4:3の黒帯がない、16:9の軽い画像になる
 *
 * 必要なもの：Node.js 18+ と ffmpeg
 * 使い方：  node tools/make-thumbs.mjs
 * 実行後、works.js の各作品の thumbnail に表示されたパスを設定してください。
 */
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { WORKS } = await import(pathToFileURL(join(root, 'js/data/works.js')).href);
const outDir = join(root, 'assets/thumbs');
mkdirSync(outDir, { recursive: true });

for (const w of WORKS) {
  if (!w.youtubeId) continue;
  let buf = null;
  for (const size of ['maxresdefault', 'sddefault', 'hqdefault']) {
    const res = await fetch(`https://i.ytimg.com/vi/${w.youtubeId}/${size}.jpg`);
    if (res.ok) {
      buf = Buffer.from(await res.arrayBuffer());
      break;
    }
  }
  if (!buf) {
    console.warn(`× ${w.id}: 取得できませんでした`);
    continue;
  }
  const tmp = join(outDir, `.${w.id}.jpg`);
  const out = join(outDir, `${w.id}.webp`);
  writeFileSync(tmp, buf);
  // 16:9 に中央で切り抜き → 960×540 → WebP
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', tmp, '-vf', "crop='min(iw,ih*16/9)':'min(ih,iw*9/16)',scale=960:540", '-quality', '78', out]);
  rmSync(tmp);
  console.log(`✓ ${w.id}  →  thumbnail: 'assets/thumbs/${w.id}.webp'`);
}
