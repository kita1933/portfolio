import * as THREE from 'three';
import { CATEGORIES } from '../data/works.js';

const SCREEN_ASPECT = 16 / 9;

/** YouTubeサムネイルの候補URL（高解像度→標準の順） */
export function youtubeThumbs(id) {
  return [`https://i.ytimg.com/vi/${id}/maxresdefault.jpg`, `https://i.ytimg.com/vi/${id}/hqdefault.jpg`];
}

/** 2D一覧用（CORS不要なので<img>でそのまま使える） */
export function thumbnailUrl(work) {
  return work.thumbnail || `https://i.ytimg.com/vi/${work.youtubeId}/hqdefault.jpg`;
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      // YouTubeは存在しない解像度に 120x90 のダミー画像を返すことがある
      if (img.naturalWidth <= 120) reject(new Error('placeholder image'));
      else resolve(img);
    };
    img.onerror = () => reject(new Error(`failed: ${url}`));
    img.src = url;
  });
}

/** 画面(16:9)に対して画像を cover で収めるためのUV変換 */
export function coverUv(imageAspect, target = SCREEN_ASPECT) {
  if (imageAspect > target) {
    const s = target / imageAspect;
    return { scale: new THREE.Vector2(s, 1), offset: new THREE.Vector2((1 - s) / 2, 0) };
  }
  const s = imageAspect / target;
  return { scale: new THREE.Vector2(1, s), offset: new THREE.Vector2(0, (1 - s) / 2) };
}

function finishTexture(tex, renderer) {
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 作品サムネイルのテクスチャを取得。
 * 指定画像 → YouTube(maxres) → YouTube(hq) → 自動生成カード の順に試す。
 */
export async function loadWorkTexture(work, renderer, { small = false } = {}) {
  const candidates = [];
  if (work.image) candidates.push(work.image);
  if (work.thumbnail) candidates.push(work.thumbnail);
  if (work.youtubeId) {
    const [maxres, hq] = youtubeThumbs(work.youtubeId);
    if (!small) candidates.push(maxres);
    candidates.push(hq);
  }
  for (const url of candidates) {
    try {
      const img = await loadImage(url);
      const tex = finishTexture(new THREE.Texture(img), renderer);
      return { texture: tex, uv: coverUv(img.naturalWidth / img.naturalHeight), generated: false };
    } catch (e) {
      /* 次の候補へ */
    }
  }
  const tex = finishTexture(new THREE.CanvasTexture(await createTitleCard(work)), renderer);
  return { texture: tex, uv: coverUv(SCREEN_ASPECT), generated: true };
}

/** サムネイルが取得できない場合のタイトルカード（Canvasで生成） */
export async function createTitleCard(work) {
  try {
    await document.fonts.ready;
  } catch (e) { /* noop */ }
  const W = 1024, H = 576;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const accent = (CATEGORIES[work.category] || {}).color || '#ffffff';

  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#15171b');
  bg.addColorStop(1, '#07080a');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  // 斜めの光
  const light = g.createRadialGradient(W * 0.78, H * 0.2, 0, W * 0.78, H * 0.2, W * 0.7);
  light.addColorStop(0, hexA(accent, 0.22));
  light.addColorStop(1, hexA(accent, 0));
  g.fillStyle = light;
  g.fillRect(0, 0, W, H);

  // 細いグリッド
  g.strokeStyle = 'rgba(255,255,255,0.035)';
  g.lineWidth = 1;
  for (let x = 0; x <= W; x += 64) { g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, H); g.stroke(); }
  for (let y = 0; y <= H; y += 64) { g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(W, y + 0.5); g.stroke(); }

  const font = `'Inter', 'Space Grotesk', 'Hiragino Sans', 'Noto Sans JP', system-ui, sans-serif`;
  g.fillStyle = accent;
  g.font = `500 22px ${font}`;
  g.letterSpacing = '6px';
  g.fillText(work.category || '', 72, 96);
  g.fillRect(72, 118, 56, 2);

  g.fillStyle = '#f2f4f7';
  g.letterSpacing = '0px';
  g.font = `300 54px ${font}`;
  g.letterSpacing = '4px';
  wrapText(g, work.title || '', 72, H - 150, W - 144, 64);
  if (work.subtitle) {
    g.fillStyle = 'rgba(242,244,247,0.55)';
    g.font = `300 24px ${font}`;
    g.letterSpacing = '3px';
    g.fillText(work.subtitle, 72, H - 88);
  }

  // 再生アイコン
  g.strokeStyle = 'rgba(255,255,255,0.55)';
  g.lineWidth = 2;
  g.beginPath();
  g.arc(W - 120, 104, 34, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.8)';
  g.beginPath();
  g.moveTo(W - 130, 88);
  g.lineTo(W - 130, 120);
  g.lineTo(W - 103, 104);
  g.closePath();
  g.fill();
  return c;
}

function wrapText(g, text, x, y, maxW, lh) {
  const chars = [...text];
  const lines = [];
  let line = '';
  for (const ch of chars) {
    if (g.measureText(line + ch).width > maxW && line) {
      lines.push(line);
      line = ch;
    } else line += ch;
  }
  lines.push(line);
  lines.slice(0, 3).forEach((l, i) => g.fillText(l.trim(), x, y + i * lh - (lines.length - 1) * lh * 0.5));
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/**
 * ループ映像のテクスチャ（無音）。ポスター画像を先に表示し、再生可能になったら映像へ切替。
 */
export function createVideoSource(src, posterUrl, renderer) {
  const video = document.createElement('video');
  video.src = src;
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('muted', '');
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';

  const texture = new THREE.VideoTexture(video);
  texture.colorSpace = THREE.SRGBColorSpace;

  const source = {
    video,
    texture,
    poster: null,
    ready: false,
    wanted: false,
    play() {
      this.wanted = true;
      const p = video.play();
      if (p && p.catch) p.catch(() => {});
    },
    pause() {
      this.wanted = false;
      video.pause();
    },
    dispose() {
      video.pause();
      video.removeAttribute('src');
      video.load();
      texture.dispose();
      if (this.poster) this.poster.dispose();
    },
  };

  const posterPromise = posterUrl
    ? loadImage(posterUrl).then((img) => (source.poster = finishTexture(new THREE.Texture(img), renderer))).catch(() => null)
    : Promise.resolve(null);
  video.addEventListener('playing', () => { source.ready = true; }, { once: true });
  source.loaded = posterPromise;
  return source;
}
