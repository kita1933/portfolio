import * as THREE from 'three';
import { CONFIG } from './config.js';

/**
 * PC配置：作品データの position / size を使い、省略されたものは空き場所へ自動配置。
 * 戻り値: [{ position: Vector3, rotation: Euler, width }]
 */
export function desktopLayout(items) {
  const placed = [];
  const result = [];
  // 指定済みのものを先に登録
  items.forEach((it) => {
    if (it.position) placed.push({ x: it.position.x, y: it.position.y, z: it.position.z, w: it.size || 2.2 });
  });

  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  items.forEach((it, i) => {
    let p = it.position;
    const w = it.size || autoSize(i);
    if (!p) {
      p = findFreeSpot(placed, w, rand);
      placed.push({ ...p, w });
    }
    const position = new THREE.Vector3(p.x, p.y, p.z);
    // 中心へ自然に向く回転（指定があればそれを使用）
    const ry = it.rotation && it.rotation.y !== undefined ? it.rotation.y : THREE.MathUtils.clamp(-p.x * 0.045, -0.42, 0.42);
    const rx = it.rotation && it.rotation.x !== undefined ? it.rotation.x : THREE.MathUtils.clamp(-p.y * 0.035, -0.18, 0.18);
    const rz = ((i * 37) % 7 - 3) * 0.004;
    result.push({ position, rotation: new THREE.Euler(rx, ry, rz), width: w });
  });
  return result;
}

function autoSize(i) {
  return [2.2, 1.8, 2.5, 1.6, 2.0][i % 5];
}

function findFreeSpot(placed, w, rand) {
  let best = null, bestScore = -Infinity;
  for (let k = 0; k < 80; k++) {
    const z = -2 - rand() * 8;
    const spread = 1 + (-z) * 0.12;
    const c = { x: (rand() * 2 - 1) * 8.5 * spread, y: (rand() * 2 - 1) * 3.4 * spread, z };
    // 他のモニターとの最小距離（画面上の重なりを避けるため奥行きは弱めに評価）
    let minD = Infinity;
    placed.forEach((o) => {
      const d = Math.hypot(c.x - o.x, (c.y - o.y) * 1.5, (c.z - o.z) * 0.35) - (o.w + w) * 0.5;
      minD = Math.min(minD, d);
    });
    const score = minD - Math.abs(c.x) * 0.02;
    if (score > bestScore) { bestScore = score; best = c; }
  }
  return best;
}

/**
 * スマホ配置：縦画面に合わせたカルーセル。中央が大きく、左右は奥へ下がる。
 * offset = 現在位置（小数でスワイプ途中を表現）
 * spread = 隣との間隔（モニター幅に対する倍率。横長画面では広げて重なりを防ぐ）
 */
export function mobileSlot(i, offset, centerWidth, spread = 1.08) {
  const d = i - offset;
  const ad = Math.abs(d);
  const sign = Math.sign(d);
  const h = centerWidth / CONFIG.monitor.aspect;
  // 隣（±1）は画面の左右端から斜めに覗き、その先（±2）は上方の奥に小さく浮かぶ
  const near = Math.min(ad, 1);
  const far = THREE.MathUtils.clamp(ad - 1, 0, 1.5);
  const x = sign * (near * centerWidth * spread - far * centerWidth * 0.36);
  const y = far * h * 1.7;
  const z = -near * 1.5 - far * 4.4;
  const ry = sign * -(near * 0.5 - far * 0.3);
  const visible = ad <= CONFIG.mobile.visibleRange + 0.5;
  const opacity = THREE.MathUtils.clamp(1 - far * 0.4, 0, 1) * THREE.MathUtils.clamp((CONFIG.mobile.visibleRange + 0.5 - ad) * 2, 0, 1);
  return { position: new THREE.Vector3(x, y, z), rotation: new THREE.Euler(0, ry, 0), visible, opacity, distance: ad };
}

/** スマホ：中央モニター(width)が画面幅の widthRatio になるカメラ距離 */
export function mobileCameraDistance(camera, width) {
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const byWidth = width / (CONFIG.mobile.widthRatio * 2 * tan * camera.aspect);
  const byHeight = (width / CONFIG.monitor.aspect) / (CONFIG.mobile.maxHeightRatio * 2 * tan);
  return Math.max(byWidth, byHeight);
}

/** PC：横に広い配置が画面に収まるカメラ距離（縦長気味のウィンドウでは少し引く） */
export function desktopCameraZ(camera, baseZ) {
  const designAspect = 16 / 9;
  if (camera.aspect >= designAspect) return baseZ;
  return baseZ * THREE.MathUtils.clamp(Math.pow(designAspect / camera.aspect, 0.75), 1, 1.8);
}
