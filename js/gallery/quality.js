import { CONFIG } from './config.js';

/** WebGLが使えるか（使えなければ2Dの代替表示にする） */
export function supportsWebGL() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return false;
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return true;
  } catch (e) {
    return false;
  }
}

export function isMobileLayout() {
  const narrow = window.matchMedia(`(max-width: ${CONFIG.mobileBreakpoint}px)`).matches;
  // タッチ端末：縦向き、または横向きでも高さが低い（スマホ横持ち）ならスマホ表示
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const w = window.innerWidth, h = window.innerHeight;
  return narrow || (coarse && (h > w || Math.min(w, h) <= CONFIG.mobile.shortSide));
}

export function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 端末から初期の画質プリセットを推定 */
export function forcedTier() {
  const forced = new URLSearchParams(location.search).get('quality');
  return forced && CONFIG.quality[forced] ? forced : null;
}

export function detectTier() {
  const forced = forcedTier();
  if (forced) return forced;

  const cores = navigator.hardwareConcurrency || 4;
  const memory = navigator.deviceMemory || 8;
  const saveData = navigator.connection && navigator.connection.saveData;
  const coarse = window.matchMedia('(pointer: coarse)').matches;

  if (saveData || memory <= 2 || cores <= 2) return 'low';
  if (coarse || isMobileLayout()) return 'low';
  if (cores <= 4 || memory <= 4) return 'medium';
  return 'high';
}

const ORDER = ['high', 'medium', 'low'];

/**
 * FPSを監視し、一定時間平均FPSが低ければ画質を1段階下げる。
 * 下げた回数は最大2回（high→medium→low）。
 */
export class FpsGovernor {
  constructor(initialTier, onDowngrade) {
    this.tier = initialTier;
    this.onDowngrade = onDowngrade;
    this.samples = [];
    this.lastCheck = 0;
    this.enabled = true;
  }

  /** 毎フレーム呼ぶ。dt は秒 */
  sample(dt, now) {
    if (!this.enabled || dt <= 0 || dt > 0.5) return;
    this.samples.push(dt);
    if (now - this.lastCheck < 2.5) return;
    this.lastCheck = now;
    const avg = this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
    this.samples.length = 0;
    const fps = 1 / avg;
    const cap = CONFIG.quality[this.tier].fpsCap;
    const threshold = cap ? cap * 0.8 : 42;
    if (fps < threshold) {
      const next = ORDER[ORDER.indexOf(this.tier) + 1];
      if (next) {
        this.tier = next;
        this.onDowngrade(next, fps);
      } else {
        this.enabled = false;
      }
    }
  }

  /** 演出中などはサンプリングを一時停止 */
  reset(now) {
    this.samples.length = 0;
    this.lastCheck = now;
  }
}
