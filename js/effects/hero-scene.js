/**
 * トップ（header）の背景を WebGL の3D空間で描く ― 歩いて季節をめぐる
 *
 *  - 写真（images/top.jpg）の代わりに、丘・木・朝霧・朝日・白いガラス建築・光る球をリアルタイムに描画
 *  - 長押しで歩道に沿って前へ進み、離すと止まる。長押し中に左右へ動かすと見渡せる
 *  - 進むと 春 → 夏 → 秋 → 冬 と季節がめぐり、一周（約400m）で最初の建物の前に戻る
 *    （草木の色・花・紅葉・雪、空の色、舞う花びら／光の粒／落ち葉／雪）
 *  - 歩き出すと「FOR THE NEXT」・ロゴ・ナビ・Partnership が左右へ流れて奥行きを出し、止まると戻る
 *  - 地形と草木は GPU 側で歩いた距離に合わせて途切れなく生成し直す（無限に歩ける）
 *  - 画面外・タブ非表示では停止。重い端末では解像度を自動で下げる
 *  - 「視差効果を減らす」設定では静止画として1枚だけ描画（歩く操作もなし）
 *  - WebGL が使えない・途中で失敗した場合は、元の写真の背景に戻す
 */
import * as THREE from 'three';

const root = document.documentElement;
const header = document.querySelector('body > header');
const catchEl = header && header.querySelector('.hero-catch');

function restore() {
  root.classList.remove('hero-pending', 'hero-ready');
  if (catchEl) catchEl.classList.remove('is-fx');
  if (header) {
    header.querySelectorAll(':scope > .hero-canvas, :scope > .hero-ui').forEach((c) => c.remove());
    header.classList.remove('is-walkable', 'is-walking');
  }
}

/* ------------------------------------------------------------------ 設定 */

const MOBILE = window.matchMedia('(max-width: 768px)').matches
  || (window.matchMedia('(pointer: coarse)').matches && Math.min(window.innerWidth, window.innerHeight) < 820);
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const Q = MOBILE
  ? { cols: 110, rows: 120, trees: 0.55, shrubs: 0.5, tufts: 1100, orbs: 40, flakes: 260, maxDpr: 1.5, minDpr: 0.75 }
  : { cols: 190, rows: 170, trees: 1, shrubs: 0.8, tufts: 2400, orbs: 80, flakes: 520, maxDpr: 1.75, minDpr: 1 };

const PER = 400; // 季節が一周する距離（m）。地形もこの周期でつながる
const Z0 = 30; // 最初のカメラ位置
const TAU = Math.PI * 2;
const WALK_SPEED = 8; // m/秒（一周 約50秒、1季節 約12秒）
const KEY_DIR = new THREE.Vector3(-0.35, 0.8, 0.45).normalize();

/** 季節ごとの色（春・夏・秋・冬） */
const SEASONS = [
  { name: '春', en: 'SPRING', top: [0.40, 0.60, 0.83], mid: [0.70, 0.81, 0.90], hor: [0.96, 0.93, 0.85], sun: [1.0, 0.80, 0.52], mist: [0.95, 0.95, 0.91], key: [1.0, 0.95, 0.84], sunDir: [-0.53, 0.028, -0.85], fog: 0.0031, rays: 1.0 },
  { name: '夏', en: 'SUMMER', top: [0.22, 0.48, 0.86], mid: [0.56, 0.74, 0.92], hor: [0.90, 0.93, 0.92], sun: [1.0, 0.93, 0.76], mist: [0.93, 0.96, 0.96], key: [1.08, 1.04, 0.94], sunDir: [-0.36, 0.16, -0.92], fog: 0.0025, rays: 1.15 },
  { name: '秋', en: 'AUTUMN', top: [0.42, 0.55, 0.74], mid: [0.80, 0.77, 0.72], hor: [0.99, 0.83, 0.62], sun: [1.0, 0.66, 0.34], mist: [0.98, 0.91, 0.81], key: [1.02, 0.86, 0.66], sunDir: [-0.62, 0.02, -0.78], fog: 0.0034, rays: 1.1 },
  { name: '冬', en: 'WINTER', top: [0.46, 0.58, 0.74], mid: [0.72, 0.78, 0.86], hor: [0.84, 0.87, 0.91], sun: [1.0, 0.92, 0.82], mist: [0.86, 0.89, 0.94], key: [0.80, 0.84, 0.92], sunDir: [-0.45, 0.06, -0.89], fog: 0.0040, rays: 0.45 },
];

/* ------------------------------------------------------------------ 乱数・ノイズ（JS と GLSL で同じ計算） */

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const fract = (x) => x - Math.floor(x);
const mod = (a, n) => a - n * Math.floor(a / n);
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
function hash2(x, y) {
  let a = fract(x * 0.1031), b = fract(y * 0.1031), c = fract(x * 0.1031);
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d; b += d; c += d;
  return fract((a + b) * c);
}
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function fbm(x, y, oct) {
  let s = 0, a = 0.5;
  for (let i = 0; i < oct; i++) {
    s += a * vnoise(x, y);
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 9.2;
    a *= 0.5;
  }
  return s;
}
/** 奥行き方向に PER の周期でつながる fbm（一周すると同じ景色に戻る） */
function fbmP(x, zw, f, xo, oct) {
  let t = zw / PER;
  t = t * t * (3 - 2 * t);
  const a = fbm(x * f + xo, zw * f, oct), b = fbm(x * f + xo, (zw - PER) * f, oct);
  return a + (b - a) * t;
}
/** 歩道の中心線 */
function pathX(z) {
  const zr = z - Z0;
  return 2.6 * Math.sin(zr * TAU * 3 / PER) + 1.3 * Math.sin(zr * TAU * 7 / PER);
}
/** 地形の高さ（カメラ位置に依存しない部分） */
function heightNear(x, z) {
  const zr = z - Z0;
  const zw = mod(zr, PER);
  const zc = mod(zr + PER * 0.5, PER) - PER * 0.5;
  let h = (fbmP(x, zw, 0.012, 0, 4) - 0.5) * 6;
  h += (fbmP(x, zw, 0.06, 40, 3) - 0.5) * 1.2;
  const dx = x - pathX(z);
  h *= 1 - 0.65 * Math.exp(-(dx * dx) / (2 * 14 * 14)); // 歩道のまわりは穏やか
  h -= 3.2 * Math.exp(-((zc + 140) ** 2) / (2 * 50 * 50)) * (1 - smooth(5, 35, x)); // 霧のたまる谷
  h += 11 * smooth(10, 42, x) * Math.exp(-((zc + 75) ** 2) / (2 * 40 * 40)); // 右手の丘
  h += 7 * smooth(16, 55, Math.abs(dx)) * fbmP(x, zw, 0.008, 9, 3); // 両脇の丘
  return h;
}

/* ------------------------------------------------------------------ GLSL 共通部品 */

const GLSL_NOISE = /* glsl */ `
float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i), b = hash(i + vec2(1.0, 0.0)), c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));
  return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
}
float fbm3(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; } return v; }
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; } return v; }
`;

const GLSL_WORLD = /* glsl */ `
#define PER ${PER.toFixed(1)}
#define Z0 ${Z0.toFixed(1)}
#define TAU 6.283185307
uniform vec3 uSunDir;
uniform vec3 uKeyDir;
uniform vec3 uKeyCol;
uniform vec3 uSkyTop, uSkyMid, uSkyHor, uSunCol, uMist;
uniform vec4 uSeason;
uniform float uTime;
uniform float uFogDensity;
uniform float uCamZ, uCamX, uGroundY;
${GLSL_NOISE}
float fbmP3(float x, float zw, float f, float xo) {
  float t = zw / PER; t = t * t * (3.0 - 2.0 * t);
  return mix(fbm3(vec2(x * f + xo, zw * f)), fbm3(vec2(x * f + xo, (zw - PER) * f)), t);
}
float fbmP4(float x, float zw, float f, float xo) {
  float t = zw / PER; t = t * t * (3.0 - 2.0 * t);
  return mix(fbm(vec2(x * f + xo, zw * f)), fbm(vec2(x * f + xo, (zw - PER) * f)), t);
}
float pathX(float z) {
  float zr = z - Z0;
  return 2.6 * sin(zr * TAU * 3.0 / PER) + 1.3 * sin(zr * TAU * 7.0 / PER);
}
float heightNear(vec2 p) {
  float x = p.x, z = p.y;
  float zr = z - Z0;
  float zw = mod(zr, PER);
  float zc = mod(zr + PER * 0.5, PER) - PER * 0.5;
  float h = (fbmP4(x, zw, 0.012, 0.0) - 0.5) * 6.0;
  h += (fbmP3(x, zw, 0.06, 40.0) - 0.5) * 1.2;
  float dx = x - pathX(z);
  h *= 1.0 - 0.65 * exp(-(dx * dx) / (2.0 * 14.0 * 14.0));
  h -= 3.2 * exp(-((zc + 140.0) * (zc + 140.0)) / (2.0 * 50.0 * 50.0)) * (1.0 - smoothstep(5.0, 35.0, x));
  h += 11.0 * smoothstep(10.0, 42.0, x) * exp(-((zc + 75.0) * (zc + 75.0)) / (2.0 * 40.0 * 40.0));
  h += 7.0 * smoothstep(16.0, 55.0, abs(dx)) * fbmP3(x, zw, 0.008, 9.0);
  return h;
}
// 地平線側（遠くの丘・稜線）はカメラと一緒に動く＝遠景は近づかない
float terrainH(vec2 p) {
  float h = heightNear(p);
  float dz = p.y - uCamZ, lx = p.x - uCamX;
  h += 30.0 * exp(-((lx + 30.0) * (lx + 30.0)) / (2.0 * 80.0 * 80.0) - ((dz + 265.0) * (dz + 265.0)) / (2.0 * 40.0 * 40.0)) * smoothstep(-150.0, -210.0, dz);
  h += smoothstep(-230.0, -320.0, dz) * (8.0 + 14.0 * fbm3(vec2(lx * 0.008 + 5.0, 2.0)));
  return h;
}
// 歩いた距離に合わせて、草木を前方へ配置し直す（win.x: 奥の端、win.y: 範囲の長さ）
vec3 flowPos(vec3 ip, vec2 win, out float grow) {
  float rel = mod(ip.z - uCamZ - win.x, win.y) + win.x;
  float z = uCamZ + rel;
  vec3 b = vec3(ip.x + pathX(z) - pathX(ip.z), 0.0, z);
  b.y = terrainH(b.xz) + ip.y;
  grow = smoothstep(win.x, win.x + 25.0, rel);
  return b;
}
vec3 skyColor(vec3 d) {
  float y = max(d.y, -0.05);
  vec3 c = mix(uSkyHor, uSkyMid, smoothstep(0.0, 0.16, y));
  c = mix(c, uSkyTop, smoothstep(0.12, 0.75, y));
  float s = max(dot(d, uSunDir), 0.0);
  c += uSunCol * (pow(s, 9.0) * 0.2 + pow(s, 60.0) * 0.38);
  return c;
}
vec3 fogTint(vec3 wp) {
  vec3 dir = normalize(wp - cameraPosition);
  return skyColor(normalize(vec3(dir.x, max(dir.y, 0.0) * 0.4 + 0.015, dir.z)));
}
vec3 applyFog(vec3 col, vec3 wp) {
  float dist = length(wp - cameraPosition);
  float f = 1.0 - exp(-dist * uFogDensity);
  col = mix(col, fogTint(wp), f);
  float m = exp(-max(wp.y - uGroundY + 1.2, 0.0) * 0.26) * smoothstep(22.0, 120.0, dist);
  m *= 0.5 + 0.65 * fbm(wp.xz * 0.014 + vec2(uTime * 0.012, uTime * 0.004));
  return mix(col, uMist, clamp(m * 0.85, 0.0, 0.93));
}
vec3 shade(vec3 albedo, vec3 n, vec3 wp) {
  float wrap = max((dot(n, uKeyDir) + 0.45) / 1.45, 0.0);
  vec3 amb = mix(vec3(0.42, 0.50, 0.42), vec3(0.74, 0.83, 0.93), n.y * 0.5 + 0.5);
  vec3 col = albedo * (amb * 0.58 + uKeyCol * wrap * 0.6);
  vec3 v = normalize(cameraPosition - wp);
  float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0) * (0.5 + 0.5 * dot(-v, uSunDir));
  return col + uSunCol * rim * 0.14;
}
const vec3 SNOW = vec3(0.86, 0.89, 0.94);
`;

const VS_WORLD = /* glsl */ `
varying vec3 vW;
varying vec3 vN;
varying vec2 vUv;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

/* ------------------------------------------------------------------ 本体 */

async function start() {
  const canvas = document.createElement('canvas');
  canvas.className = 'hero-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: !MOBILE, powerPreference: 'high-performance', alpha: false });
  } catch (e) {
    restore();
    return;
  }
  renderer.setClearColor(0xeef0ea, 1);
  renderer.autoClear = false;

  const V3 = (a) => new THREE.Vector3(...a);
  const shared = {
    uSunDir: { value: V3(SEASONS[0].sunDir).normalize() },
    uKeyDir: { value: KEY_DIR },
    uKeyCol: { value: V3(SEASONS[0].key) },
    uSkyTop: { value: V3(SEASONS[0].top) },
    uSkyMid: { value: V3(SEASONS[0].mid) },
    uSkyHor: { value: V3(SEASONS[0].hor) },
    uSunCol: { value: V3(SEASONS[0].sun) },
    uMist: { value: V3(SEASONS[0].mist) },
    uSeason: { value: new THREE.Vector4(1, 0, 0, 0) },
    uTime: { value: 0 },
    uFogDensity: { value: SEASONS[0].fog },
    uCamZ: { value: Z0 },
    uCamX: { value: 0 },
    uGroundY: { value: 0 },
    uArchFade: { value: 1 },
    uPxH: { value: 800 },
  };
  const R = rng(1933);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.3, 1400);

  const sky = makeSky(shared);
  scene.add(sky);
  const terrain = makeTerrain(shared);
  scene.add(terrain);
  const ridges = makeRidges(shared);
  ridges.forEach((m) => scene.add(m));
  makeTrees(shared, R).forEach((m) => scene.add(m));
  const arch = new THREE.Group(); // 最初の建築群（一周ごとに前方へ現れる）
  makeArchitecture(shared, R).forEach((m) => arch.add(m));
  scene.add(arch);
  makeOrbs(shared, R).forEach((m) => scene.add(m));
  const mist = makeMist(shared);
  scene.add(mist);
  scene.add(makeFlakes(shared, R));

  const post = makePost(shared);
  const title = catchEl ? await makeTitle(catchEl) : null;

  // ---- サイズ
  let W = 0, H = 0, dpr = Math.min(window.devicePixelRatio || 1, Q.maxDpr);
  let baseFov = 50;
  const resize = () => {
    W = header.clientWidth;
    H = header.clientHeight;
    if (!W || !H) return;
    renderer.setPixelRatio(dpr);
    renderer.setSize(W, H, false);
    const aspect = W / H;
    camera.aspect = aspect;
    // 縦長画面では横の見える範囲を確保（最低でも約64°）
    const minH = THREE.MathUtils.degToRad(64);
    const vfov = Math.max(THREE.MathUtils.degToRad(48), 2 * Math.atan(Math.tan(minH / 2) / aspect));
    baseFov = Math.min(THREE.MathUtils.radToDeg(vfov), 86);
    camera.fov = baseFov;
    camera.updateProjectionMatrix();
    post.uniforms.uAspect.value = aspect;
    shared.uPxH.value = H * dpr;
    if (title) title.layout(W, H);
  };

  header.prepend(canvas);
  resize();

  // ---- 歩く・見渡す
  const walk = { D: 0, v: 0, holding: false, yaw: 0, pitch: 0, released: 0, heading: 0, camY: heightNear(0, Z0) + 3.3, engage: 0, walked: false };
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  const ui = REDUCED ? null : makeUI();
  const parts = [...header.children].filter((el) => !el.matches('.hero-canvas, .hero-ui'));
  if (!REDUCED) bindWalk(walk, mouse, ui);
  header.__hero = { walk }; // 確認用

  // ---- 季節
  const seasonState = { idx: 0 };
  const tmp = { a: new THREE.Vector3(), b: new THREE.Vector3() };
  const updateSeason = (D) => {
    const ph = fract(D / PER) * 4;
    const i = Math.floor(ph) % 4, f = ph - Math.floor(ph);
    const t = smooth(0.68, 1.0, f);
    const j = (i + 1) % 4;
    const w = [0, 0, 0, 0];
    w[i] += 1 - t;
    w[j] += t;
    shared.uSeason.value.set(w[0], w[1], w[2], w[3]);
    const A = SEASONS[i], B = SEASONS[j];
    const mixv = (key, u) => u.value.copy(tmp.a.set(...A[key])).lerp(tmp.b.set(...B[key]), t);
    mixv('top', shared.uSkyTop);
    mixv('mid', shared.uSkyMid);
    mixv('hor', shared.uSkyHor);
    mixv('sun', shared.uSunCol);
    mixv('mist', shared.uMist);
    mixv('key', shared.uKeyCol);
    mixv('sunDir', shared.uSunDir);
    shared.uSunDir.value.normalize();
    shared.uFogDensity.value = A.fog + (B.fog - A.fog) * t;
    post.uniforms.uRays.value = A.rays + (B.rays - A.rays) * t;
    const dom = t < 0.5 ? i : j;
    if (ui && dom !== seasonState.idx) ui.setSeason(dom);
    seasonState.idx = dom;
    if (ui) ui.setProgress(fract(D / PER));
  };

  // ---- カメラ
  const pos = new THREE.Vector3();
  const target = new THREE.Vector3();
  const sunPt = new THREE.Vector3();
  const updateCamera = (t, dt, intro) => {
    const e = 1 - Math.pow(1 - intro, 3);
    const rect = header.getBoundingClientRect();
    const sp = REDUCED ? 0 : Math.min(1, Math.max(0, -rect.top / Math.max(1, rect.height)));
    const k = Math.min(1, dt * 2.4);
    mouse.x += (mouse.tx - mouse.x) * k * 0.6;
    mouse.y += (mouse.ty - mouse.y) * k * 0.6;

    const camZ = Z0 - walk.D;
    const camX = pathX(camZ);
    // 進行方向：60m 先の歩道を向く
    const ahead = pathX(camZ - 60) - camX;
    const headingT = Math.atan2(ahead, 60);
    walk.heading += (headingT - walk.heading) * Math.min(1, dt * 1.5);
    const groundY = heightNear(camX, camZ);
    walk.camY += (groundY + 3.1 - walk.camY) * Math.min(1, dt * 3);
    const moving = walk.v / WALK_SPEED;
    const drift = REDUCED ? 0 : (1 - moving);
    pos.set(
      camX + Math.sin(t * 0.07) * 0.6 * drift,
      walk.camY + (1 - e) * 2.6 + Math.sin(t * 0.11) * 0.15 * drift + Math.sin(walk.D * 1.25) * 0.05 * moving + sp * 1.2,
      camZ + (1 - e) * 10 - sp * 7,
    );
    const yaw = walk.heading + walk.yaw + mouse.x * 0.09 * (walk.holding ? 0 : 1);
    const pitch = 0.016 + walk.pitch - mouse.y * 0.03 * (walk.holding ? 0 : 1) + sp * 0.04;
    target.set(pos.x + Math.sin(yaw) * 90 * Math.cos(pitch), pos.y + Math.sin(pitch) * 90, pos.z - Math.cos(yaw) * 90 * Math.cos(pitch));
    camera.position.copy(pos);
    camera.lookAt(target);
    camera.fov = baseFov + moving * 3;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    shared.uCamZ.value = camZ;
    shared.uCamX.value = camX;
    shared.uGroundY.value = groundY;
    // 空・遠景・霧・地面はカメラと一緒に移動（中身は GPU で世界座標から計算）
    sky.position.copy(pos);
    terrain.position.set(0, 0, camZ);
    ridges.forEach((m) => m.position.set(camX * 0.9, 0, camZ - Z0));
    mist.position.set(camX, groundY - heightNear(0, Z0), camZ - Z0);
    // 建築群：一周ごとに前方へ。遠いうちは霧に溶かす
    const cyc = Math.floor((walk.D + PER * 0.5) / PER);
    arch.position.z = -cyc * PER;
    const aheadArch = camZ - (10 - cyc * PER);
    shared.uArchFade.value = 1 - smooth(110, 175, aheadArch);

    sunPt.copy(shared.uSunDir.value).multiplyScalar(600).add(pos).project(camera);
    post.uniforms.uSun.value.set(sunPt.x * 0.5 + 0.5, sunPt.y * 0.5 + 0.5);
  };

  // ---- 歩き出すとヘッダーの文字が左右へ流れる（奥行き）
  const DIRS = { 'hero-catch': [-0.62, -0.22], logo: [-0.5, -0.06], NAV: [0.55, 0.02], partnership: [0.5, 0.2] };
  let lastEngage = -1;
  const updateParts = () => {
    const e = walk.engage;
    if (Math.abs(e - lastEngage) < 0.002) return;
    lastEngage = e;
    const ee = e * e * (3 - 2 * e);
    parts.forEach((el) => {
      const key = el.tagName === 'NAV' ? 'NAV' : [...el.classList].find((c) => DIRS[c]);
      const d = DIRS[key] || [0, 0];
      if (ee < 0.001) {
        el.style.transform = '';
        el.style.opacity = '';
        el.style.pointerEvents = '';
        el.style.willChange = '';
        return;
      }
      el.style.willChange = 'transform, opacity';
      el.style.transform = `translate3d(${d[0] * W * ee}px, ${d[1] * H * ee}px, ${ee * 420}px)`;
      el.style.opacity = String(1 - smooth(0.3, 0.92, ee));
      el.style.pointerEvents = ee > 0.4 ? 'none' : '';
    });
  };

  // ---- 描画
  const render = (t, dt, intro) => {
    shared.uTime.value = t;
    post.uniforms.uIntro.value = intro;
    updateSeason(walk.D);
    updateCamera(t, dt, intro);
    updateParts();
    renderer.clear();
    renderer.render(scene, camera);
    renderer.render(post.scene, post.camera);
    if (title) {
      title.uniforms.uTime.value = t;
      title.uniforms.uReveal.value = REDUCED ? 1.3 : Math.min(1.3, Math.max(0, (t - 0.9) / 2.0));
      title.follow(W, H);
      renderer.render(title.scene, title.camera);
    }
  };

  // 最初の1枚を描いてから、写真の背景を外す
  render(REDUCED ? 30 : 0, 0.016, REDUCED ? 1 : 0);
  root.classList.add('hero-ready');
  if (catchEl && title) catchEl.classList.add('is-fx');

  if (REDUCED) {
    let rt;
    new ResizeObserver(() => {
      clearTimeout(rt);
      rt = setTimeout(() => { resize(); render(30, 0.016, 1); }, 150);
    }).observe(header);
    return;
  }
  header.classList.add('is-walkable');

  let visible = true, running = false, t0 = -1, last = 0;
  let acc = 0, frames = 0; // 自動画質調整
  const frame = (now) => {
    if (!running) return;
    requestAnimationFrame(frame);
    if (t0 < 0) { t0 = now; last = now; }
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const t = (now - t0) / 1000;
    stepWalk(walk, dt, t, ui);
    render(t, dt, Math.min(1, t / 3.4));
    if (t > 1.5 && dt < 0.25) {
      acc += dt;
      frames++;
      if (frames >= 90) {
        const avg = acc / frames;
        if (avg > 0.024 && dpr > Q.minDpr) { dpr = Math.max(Q.minDpr, dpr - 0.25); resize(); }
        acc = 0;
        frames = 0;
      }
    }
  };
  const update = () => {
    const should = visible && !document.hidden;
    if (should && !running) {
      running = true;
      requestAnimationFrame((n) => {
        if (t0 >= 0) t0 += n - last;
        last = n;
        frame(n);
      });
    }
    if (!should) {
      running = false;
      walk.holding = false;
    }
  };
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; update(); }).observe(header);
  document.addEventListener('visibilitychange', update);
  let rt;
  new ResizeObserver(() => {
    clearTimeout(rt);
    rt = setTimeout(() => {
      resize();
      lastEngage = -1;
      if (!running) render(shared.uTime.value, 0.016, 1);
    }, 120);
  }).observe(header);
  update();
}

/* ------------------------------------------------------------------ 歩く操作 */

function stepWalk(walk, dt, t, ui) {
  const target = walk.holding ? WALK_SPEED : 0;
  walk.v += (target - walk.v) * Math.min(1, dt * (walk.holding ? 1.8 : 2.6));
  if (walk.v < 0.02 && !walk.holding) walk.v = 0;
  walk.D += walk.v * dt;
  if (walk.holding) walk.released = t;
  const idle = t - walk.released;
  // 離して少したったら、視線を進行方向へゆっくり戻す
  if (!walk.holding && idle > 1.6) {
    const k = Math.min(1, dt * 0.9);
    walk.yaw -= walk.yaw * k;
    walk.pitch -= walk.pitch * k;
  }
  // 文字が左右へ流れる量：歩いている間は 1、止まって約1.2秒で戻り始める
  const engageT = walk.holding || walk.v > 0.6 || idle < 1.2 ? (walk.D > 0.5 || walk.holding ? 1 : 0) : 0;
  const rate = engageT > walk.engage ? 1.6 : 0.9;
  walk.engage += Math.sign(engageT - walk.engage) * Math.min(Math.abs(engageT - walk.engage), dt * rate);
  if (ui) ui.setWalking(walk.holding, walk.walked);
}

function bindWalk(walk, mouse, ui) {
  const ignore = (e) => e.target.closest('a, button, input, textarea, select, label');
  let pid = null, sx = 0, sy = 0, lx = 0, ly = 0, timer = 0, type = 'mouse';
  const begin = () => {
    walk.holding = true;
    walk.walked = true;
    header.classList.add('is-walking');
  };
  const end = () => {
    clearTimeout(timer);
    timer = 0;
    pid = null;
    walk.holding = false;
    header.classList.remove('is-walking');
  };
  header.addEventListener('pointerdown', (e) => {
    if (pid !== null || ignore(e) || (e.pointerType === 'mouse' && e.button !== 0)) return;
    pid = e.pointerId;
    type = e.pointerType;
    sx = lx = e.clientX;
    sy = ly = e.clientY;
    if (type === 'mouse' || type === 'pen') {
      e.preventDefault(); // 文字の選択を防ぐ
      try { header.setPointerCapture(pid); } catch (err) { /* 無視 */ }
      begin();
    } else {
      // タッチは少し長押ししてから歩き出す（すぐ動かした場合はページのスクロール）
      timer = setTimeout(() => {
        timer = 0;
        try { header.setPointerCapture(pid); } catch (err) { /* 無視 */ }
        begin();
      }, 180);
    }
  });
  header.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pid) {
      if (e.pointerType === 'mouse' && pid === null) {
        const r = header.getBoundingClientRect();
        mouse.tx = (e.clientX - r.left) / r.width * 2 - 1;
        mouse.ty = (e.clientY - r.top) / r.height * 2 - 1;
      }
      return;
    }
    if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) { end(); return; }
    if (!walk.holding) return;
    const s = type === 'mouse' ? 0.0042 : 0.0062;
    walk.yaw = THREE.MathUtils.clamp(walk.yaw + (e.clientX - lx) * s, -1.75, 1.75);
    walk.pitch = THREE.MathUtils.clamp(walk.pitch - (e.clientY - ly) * s * 0.5, -0.25, 0.3);
    lx = e.clientX;
    ly = e.clientY;
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((n) => header.addEventListener(n, (e) => { if (e.pointerId === pid) end(); }));
  window.addEventListener('blur', end);
  // 歩いている間はページをスクロールさせない（タッチ）
  header.addEventListener('touchmove', (e) => { if (walk.holding && e.cancelable) e.preventDefault(); }, { passive: false });
  header.addEventListener('contextmenu', (e) => { if (walk.holding || timer || type !== 'mouse') e.preventDefault(); });
  header.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && pid === null) { mouse.tx = 0; mouse.ty = 0; } });
}

function makeUI() {
  const el = document.createElement('div');
  el.className = 'hero-ui';
  el.setAttribute('aria-hidden', 'true');
  const touch = window.matchMedia('(pointer: coarse)').matches;
  el.innerHTML = `
    <div class="hero-season">
      <span class="hero-season__jp"></span><span class="hero-season__en"></span>
      <span class="hero-season__track">${SEASONS.map(() => '<i></i>').join('')}<b></b></span>
    </div>
    <div class="hero-hint">
      <span class="hero-hint__dot"></span>
      <span>${touch ? '長押しで歩く・そのまま左右になぞって見渡す' : '長押しで歩く・押したまま左右に動かして見渡す'}</span>
    </div>`;
  header.appendChild(el);
  const jp = el.querySelector('.hero-season__jp');
  const en = el.querySelector('.hero-season__en');
  const bar = el.querySelector('.hero-season__track b');
  const dots = el.querySelectorAll('.hero-season__track i');
  const setSeason = (i) => {
    el.classList.remove('is-season-in');
    void el.offsetWidth;
    jp.textContent = SEASONS[i].name;
    en.textContent = SEASONS[i].en;
    dots.forEach((d, k) => d.classList.toggle('is-on', k === i));
    el.dataset.season = SEASONS[i].en.toLowerCase();
    el.classList.add('is-season-in');
  };
  setSeason(0);
  let lastP = -1, lastW = null;
  return {
    setSeason,
    setProgress: (p) => {
      if (Math.abs(p - lastP) < 0.001) return;
      lastP = p;
      bar.style.transform = `translateX(${(p * 100).toFixed(2)}%)`;
    },
    setWalking: (holding, walked) => {
      const k = `${holding}|${walked}`;
      if (k === lastW) return;
      lastW = k;
      el.classList.toggle('is-walking', holding);
      el.classList.toggle('is-walked', walked);
    },
  };
}

/* ------------------------------------------------------------------ 空 */

function makeSky(shared) {
  const mat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      ${GLSL_WORLD}
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = skyColor(d);
        float s = max(dot(d, uSunDir), 0.0);
        c += vec3(1.0, 0.96, 0.86) * smoothstep(0.9991, 0.99965, s) * mix(1.2, 0.6, uSeason.w);
        // 薄い雲（冬は厚め）
        vec2 p = d.xz / max(d.y + 0.08, 0.05);
        float cover = mix(0.55, 0.42, uSeason.w);
        float cl = smoothstep(cover, cover + 0.3, fbm(p * vec2(0.6, 2.2) + vec2(uTime * 0.006, 0.0)));
        c = mix(c, mix(vec3(1.0, 0.98, 0.95), vec3(0.9, 0.92, 0.95), uSeason.w), cl * mix(0.28, 0.5, uSeason.w) * smoothstep(0.02, 0.2, d.y));
        gl_FragColor = vec4(c, 1.0);
      }`,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 24), mat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  return sky;
}

/* ------------------------------------------------------------------ 地形（カメラと一緒に動き、高さは GPU で計算） */

function makeTerrain(shared) {
  const cols = Q.cols, rows = Q.rows;
  const pos = new Float32Array((cols + 1) * (rows + 1) * 3);
  let k = 0;
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    const z = 32 - 427 * Math.pow(t, 1.65); // カメラからの距離（手前ほど細かく）
    for (let i = 0; i <= cols; i++) {
      const u = i / cols * 2 - 1;
      pos[k] = Math.sign(u) * Math.pow(Math.abs(u), 1.5) * 480;
      pos[k + 1] = 0;
      pos[k + 2] = z;
      k += 3;
    }
  }
  const idx = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 1, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN;
      ${GLSL_WORLD}
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        float h = terrainH(w.xz);
        float e = 0.6;
        float hx = terrainH(w.xz + vec2(e, 0.0)) - h;
        float hz = terrainH(w.xz + vec2(0.0, e)) - h;
        vN = normalize(vec3(-hx, e, -hz));
        w.y = h;
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN;
      ${GLSL_WORLD}
      void main() {
        vec3 n = normalize(vN);
        vec4 s = uSeason;
        float dist = length(vW - cameraPosition);
        float g1 = fbm(vW.xz * 0.045);
        float g2 = noise(vW.xz * 0.7);
        float dry = smoothstep(0.6, 0.82, fbm(vW.xz * 0.02 + 3.0));
        // 季節ごとの地面の色
        vec3 sp = mix(vec3(0.28, 0.46, 0.17), vec3(0.50, 0.66, 0.28), g1);
        vec3 su = mix(vec3(0.20, 0.38, 0.13), vec3(0.38, 0.56, 0.20), g1);
        vec3 au = mix(vec3(0.52, 0.46, 0.22), vec3(0.70, 0.58, 0.28), g1);
        vec3 grass = sp * s.x + su * s.y + au * s.z + mix(vec3(0.5, 0.52, 0.42), vec3(0.6, 0.58, 0.4), g1) * s.w;
        grass = mix(grass, grass * vec3(0.85, 1.05, 0.85), g2 * 0.35);
        grass = mix(grass, vec3(0.56, 0.60, 0.36) * (1.0 - s.z * 0.1) + vec3(0.1, 0.0, -0.05) * s.z, dry * 0.4 * (1.0 - s.w));
        float near = 1.0 - smoothstep(10.0, 40.0, dist);
        grass *= 1.0 - (noise(vW.xz * 4.0) - 0.5) * 0.22 * near;
        // 春は小さな花、秋は落ち葉
        vec2 cell = floor(vW.xz * 3.0);
        float hc = hash(cell);
        vec2 fp = fract(vW.xz * 3.0) - 0.5 - (vec2(hash(cell + 7.1), hash(cell + 3.3)) - 0.5) * 0.5;
        float dot1 = smoothstep(0.16, 0.08, length(fp)) * (1.0 - smoothstep(18.0, 45.0, dist));
        vec3 flower = hc > 0.5 ? vec3(1.0, 0.95, 0.75) : (hc > 0.25 ? vec3(1.0, 0.78, 0.86) : vec3(0.98, 0.86, 0.35));
        grass = mix(grass, flower, dot1 * step(0.86, hash(cell + 11.0)) * s.x);
        vec3 leafc = hc > 0.5 ? vec3(0.82, 0.36, 0.10) : vec3(0.90, 0.62, 0.18);
        grass = mix(grass, leafc, dot1 * step(0.72, hash(cell + 11.0)) * s.z);

        // 歩道（両端に光るライン）
        float dx = abs(vW.x - pathX(vW.z));
        float far = 1.0 - smoothstep(140.0, 260.0, dist);
        float pathM = (1.0 - smoothstep(0.78, 0.84, dx)) * far;
        vec3 pathC = mix(vec3(0.84, 0.87, 0.85), vec3(0.82, 0.80, 0.74), s.z);
        grass = mix(grass, pathC, pathM);
        // 雪
        float snow = s.w * (0.82 + 0.18 * smoothstep(0.5, 0.95, n.y)) * (1.0 - pathM * 0.55);
        grass = mix(grass, SNOW * (0.92 + 0.08 * g2), snow);

        vec3 col = shade(grass, n, vW);
        col += vec3(0.0, 0.03, 0.06) * s.w * (1.0 - n.y); // 雪の陰は青く
        col = applyFog(col, vW);
        float edge = exp(-pow((dx - 0.84) / 0.045, 2.0)) * far * (0.9 + 0.1 * sin(uTime * 1.3 + vW.z * 0.4));
        col = mix(col, vec3(0.88, 1.0, 0.92) * 1.25, edge * exp(-dist * uFogDensity * 0.8));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

/** 奥の稜線と森のシルエット（カメラと一緒に動く＝近づかない） */
function makeRidges(shared) {
  const layers = [
    { z: -300, base: 14, amp: 18, tree: 2.6, seed: 1, n: 1400 },
    { z: -390, base: 24, amp: 26, tree: 3.2, seed: 2, n: 1000 },
    { z: -500, base: 40, amp: 36, tree: 0, seed: 3, n: 500 },
  ];
  const mat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: VS_WORLD,
    fragmentShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN; varying vec2 vUv;
      ${GLSL_WORLD}
      void main() {
        vec3 col = mix(vec3(0.16, 0.28, 0.20), vec3(0.24, 0.38, 0.26), vUv.y);
        col = mix(col, vec3(0.42, 0.30, 0.16), uSeason.z * 0.5);
        col *= 0.9 + 0.2 * noise(vW.xy * vec2(0.3, 0.8));
        col = mix(col, vec3(0.78, 0.82, 0.88), uSeason.w * 0.55 * smoothstep(0.4, 1.0, vUv.y));
        gl_FragColor = vec4(applyFog(col, vW), 1.0);
      }`,
  });
  return layers.map((L) => {
    const pos = new Float32Array((L.n + 1) * 2 * 3);
    const uv = new Float32Array((L.n + 1) * 2 * 2);
    const idx = [];
    for (let i = 0; i <= L.n; i++) {
      const x = -1000 + 2000 * (i / L.n);
      const forest = smooth(0.35, 0.55, vnoise(x * 0.01 + L.seed * 7, L.seed));
      const top = L.base + L.amp * fbm(x * 0.0045 + L.seed * 11, L.seed * 3.1, 4)
        + L.tree * forest * (0.4 + 0.6 * hash2(i, L.seed)) + L.tree * 0.6 * forest;
      pos.set([x, -40, L.z, x, top, L.z], i * 6);
      uv.set([i / L.n, 0, i / L.n, 1], i * 4);
      if (i < L.n) {
        const a = i * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length).fill(0), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    return m;
  });
}

/* ------------------------------------------------------------------ 木・草 */

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
// 部位の種類（季節の表現に使う）
const K_TRUNK = 0, K_LEAF = 1, K_CONIFER = 2, K_GRASS = 3, K_SHRUB = 4;

/** 複数の形を1つにまとめる（色・揺れ・種類・部位の中心を頂点ごとに持たせる） */
function mergeParts(parts) {
  let n = 0;
  const geos = parts.map((p) => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo;
    g.applyMatrix4(p.matrix);
    n += g.attributes.position.count;
    return g;
  });
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const sway = new Float32Array(n), kind = new Float32Array(n), center = new Float32Array(n * 3);
  let o = 0;
  geos.forEach((g, i) => {
    const p = parts[i];
    const c = new THREE.Vector3().setFromMatrixPosition(p.matrix);
    const cnt = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    for (let v = 0; v < cnt; v++) {
      col.set(p.color, (o + v) * 3);
      center.set([c.x, c.y, c.z], (o + v) * 3);
      sway[o + v] = p.sway;
      kind[o + v] = p.kind;
    }
    o += cnt;
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSway', new THREE.BufferAttribute(sway, 1));
  geo.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
  geo.setAttribute('aCenter', new THREE.BufferAttribute(center, 3));
  return geo;
}

function branch(a, b, r0, r1) {
  const d = _v.copy(b).sub(a);
  const len = d.length();
  const geo = new THREE.CylinderGeometry(r1, r0, len, 6, 1, true);
  const m = new THREE.Matrix4().compose(
    a.clone().add(b).multiplyScalar(0.5),
    new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()),
    new THREE.Vector3(1, 1, 1),
  );
  return { geo, matrix: m, kind: K_TRUNK };
}

function jitterColor(R, base, amt) {
  return base.map((c) => Math.max(0, c * (1 + (R() - 0.5) * amt)));
}

/** 傘のように広がる木 */
function treeUmbrella(R, { H = 6, rad = 4, forkH = 0.45, flat = 0.32, pads = 5, leaf = [0.22, 0.40, 0.16] }) {
  const parts = [];
  const trunk = [0.32, 0.25, 0.19];
  const base = new THREE.Vector3(0, -0.3, 0);
  const fork = new THREE.Vector3((R() - 0.5) * 0.8, H * forkH, (R() - 0.5) * 0.6);
  parts.push({ ...branch(base, fork, H * 0.045, H * 0.032), color: trunk, sway: 0 });
  for (let i = 0; i < pads; i++) {
    const a = (i / pads) * Math.PI * 2 + R() * 0.8;
    const r = i === 0 ? 0 : rad * (0.45 + R() * 0.35);
    const end = new THREE.Vector3(Math.cos(a) * r, H * (0.86 + R() * 0.12), Math.sin(a) * r);
    if (i > 0) parts.push({ ...branch(fork, end, H * 0.022, H * 0.012), color: trunk, sway: 0.3 });
    // 冬に見える細い枝
    if (i > 0) {
      const tip = end.clone().add(new THREE.Vector3(Math.cos(a + 0.6) * rad * 0.3, H * 0.08, Math.sin(a + 0.6) * rad * 0.3));
      parts.push({ ...branch(end, tip, H * 0.012, H * 0.005), color: trunk, sway: 0.5 });
    }
    const s = rad * (i === 0 ? 0.62 : 0.4 + R() * 0.18);
    const m = new THREE.Matrix4().compose(
      end.clone().add(new THREE.Vector3(0, s * flat * 0.4, 0)),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(R() * 0.2, R() * 6, R() * 0.2)),
      new THREE.Vector3(s, s * flat, s),
    );
    parts.push({ geo: new THREE.IcosahedronGeometry(1, 1), matrix: m, color: jitterColor(R, leaf, 0.25), sway: 1, kind: K_LEAF });
  }
  return mergeParts(parts);
}

/** 針葉樹 */
function treeConifer(R, { H = 8 } = {}) {
  const parts = [];
  parts.push({ ...branch(new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(0, H * 0.35, 0), H * 0.03, H * 0.02), color: [0.28, 0.22, 0.17], sway: 0 });
  for (let i = 0; i < 3; i++) {
    const r = H * (0.26 - i * 0.06);
    const h = H * (0.42 - i * 0.06);
    const y = H * (0.22 + i * 0.22) + h / 2;
    const m = new THREE.Matrix4().compose(new THREE.Vector3(0, y, 0), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
    parts.push({ geo: new THREE.ConeGeometry(r, h, 7, 1, true), matrix: m, color: jitterColor(R, [0.09, 0.21, 0.12], 0.2), sway: 0.6, kind: K_CONIFER });
  }
  return mergeParts(parts);
}

function shrub(R) {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const s = 0.5 + R() * 0.5;
    parts.push({
      geo: new THREE.IcosahedronGeometry(1, 1),
      matrix: new THREE.Matrix4().compose(new THREE.Vector3((R() - 0.5) * 1.2, s * 0.5, (R() - 0.5) * 1.2), new THREE.Quaternion(), new THREE.Vector3(s, s * 0.75, s)),
      color: jitterColor(R, [0.24, 0.42, 0.16], 0.3),
      sway: 0.5,
      kind: K_SHRUB,
    });
  }
  return mergeParts(parts);
}

/** 草の房（細い三角の葉を5枚） */
function grassTuft(R) {
  const pos = [], nor = [], col = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + R();
    const h = 0.4 + R() * 0.45;
    const w = 0.05;
    const cx = Math.cos(a) * 0.1, cz = Math.sin(a) * 0.1;
    const px = -Math.sin(a) * w, pz = Math.cos(a) * w;
    const tx = cx + Math.cos(a) * 0.2, tz = cz + Math.sin(a) * 0.2;
    pos.push(cx - px, 0, cz - pz, cx + px, 0, cz + pz, tx, h, tz);
    for (let k = 0; k < 3; k++) nor.push(Math.cos(a) * 0.3, 0.95, Math.sin(a) * 0.3);
    const c = jitterColor(R, [0.26, 0.44, 0.16], 0.35);
    col.push(...c, ...c, ...c);
  }
  const g = new THREE.BufferGeometry();
  const n = pos.length / 3;
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aCol', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aSway', new THREE.Float32BufferAttribute(new Array(n).fill(0.5), 1));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(new Array(n).fill(K_GRASS), 1));
  g.setAttribute('aCenter', new THREE.Float32BufferAttribute(new Array(n * 3).fill(0), 3));
  return g;
}

/**
 * 草木の材質
 *  flow: 歩いた距離に合わせて前方へ配置し直す（win = [奥の端, 範囲の長さ]）／false なら固定（建築の植え込み）
 *  blossom: 春に一部の木が花を咲かせる
 */
function plantMaterial(shared, { flow = true, win = [-220, 245], blossom = 0 } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uFlow: { value: flow ? 1 : 0 }, uWin: { value: new THREE.Vector2(...win) }, uBlossom: { value: blossom } },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec3 aCol;
      attribute float aSway;
      attribute float aKind;
      attribute vec3 aCenter;
      uniform float uFlow, uArchFade;
      uniform vec2 uWin;
      varying vec3 vW; varying vec3 vN; varying vec3 vCol; varying float vKind; varying float vIh;
      ${GLSL_WORLD}
      void main() {
        mat4 im = mat4(1.0);
        #ifdef USE_INSTANCING
          im = instanceMatrix;
        #endif
        vec3 ip = im[3].xyz;
        vIh = hash(ip.xz * 0.37 + 1.7);
        float grow = 1.0;
        vec3 base = ip;
        if (uFlow > 0.5) base = flowPos(ip, uWin, grow);
        vec3 local = position;
        float wi = uSeason.w;
        // 冬：広葉樹の葉は落ちて枝だけに、草は雪に埋もれる
        if (aKind > 0.5 && aKind < 1.5) local = mix(local, aCenter, 0.9 * wi);
        if (aKind > 2.5 && aKind < 3.5) local.y *= mix(1.0, 0.3, wi);
        vec3 w = base + mat3(im) * local * grow;
        w = (modelMatrix * vec4(w, 1.0)).xyz;
        float sw = aSway * (sin(uTime * 0.8 + base.x * 0.37 + base.z * 0.21) * 0.6 + sin(uTime * 1.9 + base.z) * 0.25) * 0.035 * max(position.y, 0.0);
        w.x += sw; w.z += sw * 0.4;
        vW = w;
        vN = normalize(mat3(modelMatrix) * mat3(im) * normal);
        vCol = aCol; vKind = aKind;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uBlossom, uFlow, uArchFade;
      varying vec3 vW; varying vec3 vN; varying vec3 vCol; varying float vKind; varying float vIh;
      ${GLSL_WORLD}
      vec3 seasonal(vec3 base, float ih, float blossom) {
        vec3 sp = base * vec3(1.06, 1.12, 1.0);
        if (blossom > 0.5 && ih < 0.42) sp = mix(vec3(1.05, 0.72, 0.84), vec3(1.1, 0.88, 0.94), fract(ih * 7.0));
        vec3 su = base * vec3(0.78, 0.92, 0.74);
        vec3 au = ih < 0.33 ? vec3(0.78, 0.26, 0.09) : (ih < 0.7 ? vec3(0.88, 0.52, 0.12) : vec3(0.86, 0.72, 0.22));
        vec3 wi = base * 0.6;
        return sp * uSeason.x + su * uSeason.y + au * uSeason.z + wi * uSeason.w;
      }
      void main() {
        vec3 n = normalize(vN);
        if (!gl_FrontFacing) n = -n;
        float k = vKind;
        vec3 alb = vCol;
        float leafy = 0.0;
        if (k < 0.5) alb = vCol * (1.0 - 0.25 * uSeason.w);
        else if (k < 1.5) { alb = seasonal(vCol, vIh, uBlossom); leafy = 1.0; }
        else if (k < 2.5) { alb = vCol * (1.0 - 0.12 * uSeason.z - 0.15 * uSeason.w); leafy = 1.0; }
        else if (k < 3.5) alb = vCol * (uSeason.x * 1.1 + uSeason.y * 0.9) + vec3(0.62, 0.54, 0.28) * uSeason.z * (0.8 + 0.4 * vIh) + SNOW * 0.9 * uSeason.w;
        else { alb = seasonal(vCol, fract(vIh * 3.1), 0.0); leafy = 1.0; }
        alb *= 0.82 + 0.36 * noise(vW.xz * 1.6 + vW.y * 1.3);
        float ao = mix(1.0, 0.5 + 0.5 * smoothstep(-0.7, 0.8, n.y), leafy);
        vec3 col = shade(alb, n, vW) * ao;
        vec3 v = normalize(vW - cameraPosition);
        col += alb * uSunCol * pow(max(dot(v, uSunDir), 0.0), 6.0) * 0.45 * leafy;
        // 冬：上を向いた面に雪
        float snow = uSeason.w * smoothstep(0.15, 0.65, n.y) * (k < 0.5 ? 0.6 : 0.85);
        col = mix(col, shade(SNOW, n, vW), snow);
        col = applyFog(col, vW);
        if (uFlow < 0.5) col = mix(fogTint(vW), col, uArchFade);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

function instanced(geo, mat, list) {
  const mesh = new THREE.InstancedMesh(geo, mat, list.length);
  list.forEach((p, i) => {
    _q.setFromEuler(new THREE.Euler(p.tx || 0, p.ry || 0, p.tz || 0));
    _s.setScalar(p.s);
    _m.compose(_v.set(p.x, p.y || 0, p.z), _q, _s);
    mesh.setMatrixAt(i, _m);
  });
  mesh.frustumCulled = false;
  return mesh;
}

function makeTrees(shared, R) {
  const out = [];
  const rnd = (a, b) => a + (b - a) * R();
  const tilt = () => ({ tx: rnd(-0.05, 0.05), tz: rnd(-0.06, 0.06), ry: rnd(0, 6.28) });
  const offPath = (x, z, w) => Math.abs(x - pathX(z)) > w;
  // y は地面からの高さ（地面の高さは GPU で計算）

  // 傘型（手前左の大きな木・草原にぽつんと立つ木・遠景）
  const umbrellaA = [
    { x: -23, z: 5, s: 2.3 },
    { x: -27, z: -6, s: 1.6 },
    { x: -13, z: -24, s: 1.05 },
    { x: -40, z: -58, s: 1.1 },
    { x: -9, z: -78, s: 0.85 },
    { x: 9, z: -102, s: 0.8 },
  ];
  const nA = Math.round(22 * Q.trees);
  for (let i = 0; i < nA; i++) {
    const x = rnd(-160, 120), z = rnd(-60, -190);
    if (!offPath(x, z, 8)) continue;
    umbrellaA.push({ x, z, s: rnd(0.65, 1.15) });
  }
  for (let i = 0; i < 4; i++) umbrellaA.push({ x: rnd(-40, -16) * (R() < 0.5 ? 1 : -1), z: rnd(-120, -190), s: rnd(1.2, 1.7) });
  out.push(instanced(treeUmbrella(R, { H: 6, rad: 4.2, pads: 6 }), plantMaterial(shared, { win: [-215, 245], blossom: 1 }), umbrellaA.map((p) => ({ ...p, ...tilt() }))));

  // 右手の丘の背の高い木（ところどころ左手にも）
  const tall = [];
  const nT = Math.round(22 * Q.trees);
  for (let i = 0; i < nT; i++) {
    const side = i < nT * 0.75 ? 1 : -1;
    const x = side * rnd(18, 55), z = rnd(-12, -200);
    tall.push({ x, z, s: rnd(1.25, 1.9) });
  }
  tall.push({ x: 32, z: 2, s: 2.1 }, { x: 40, z: -8, s: 1.8 });
  out.push(instanced(treeUmbrella(R, { H: 10, rad: 3.6, forkH: 0.6, flat: 0.5, pads: 7, leaf: [0.19, 0.35, 0.15] }), plantMaterial(shared, { win: [-215, 245] }), tall.map((p) => ({ ...p, ...tilt() }))));

  // 針葉樹
  const con = [];
  const nC = Math.round(190 * Q.trees);
  for (let i = 0; i < nC; i++) {
    const r = R();
    let x, z, s;
    if (r < 0.4) { x = rnd(-200, 90); z = rnd(-170, -215); s = rnd(0.6, 1.1); if (vnoise(x * 0.04, z * 0.04) < 0.55) continue; }
    else if (r < 0.7) { x = (R() < 0.7 ? 1 : -1) * rnd(22, 70); z = rnd(-25, -200); s = rnd(1.0, 1.7); }
    else { x = rnd(-260, 200); z = rnd(-100, -215); s = rnd(1.0, 2.0); if (!offPath(x, z, 30) || vnoise(x * 0.03 + 5, z * 0.03) < 0.5) continue; }
    con.push({ x, z, s, ry: rnd(0, 6.28) });
  }
  out.push(instanced(treeConifer(R, { H: 8 }), plantMaterial(shared, { win: [-220, 250] }), con));

  // 低木
  const sh = [];
  const nS = Math.round(220 * Q.shrubs);
  for (let i = 0; i < nS; i++) {
    const x = (R() < 0.5 ? -1 : 1) * rnd(4, 50), z = rnd(-110, 8);
    if (!offPath(x, z, 4)) continue;
    sh.push({ x, z, s: rnd(0.3, 0.75), ry: rnd(0, 6.28) });
  }
  out.push(instanced(shrub(R), plantMaterial(shared, { win: [-112, 122] }), sh));

  // 手前の草
  const tufts = [];
  for (let i = 0; i < Q.tufts; i++) {
    const x = rnd(-30, 30), z = rnd(-14, 27);
    if (!offPath(x, z, 1.4)) continue;
    if (vnoise(x * 0.25, z * 0.25) < 0.35) continue;
    tufts.push({ x, z, y: -0.05, s: rnd(0.35, 0.8), ry: rnd(0, 6.28) });
  }
  out.push(instanced(grassTuft(R), plantMaterial(shared, { win: [-41, 46] }), tufts));
  return out;
}

/* ------------------------------------------------------------------ 白いガラス建築（スタート地点。一周ごとに前方に現れる） */

/** 曲線に沿って長方形の断面を押し出す（s：横方向、u：上方向） */
function sweep(points, { closed = false, s0, s1, u0, u1, seg = 160 }) {
  const curve = new THREE.CatmullRomCurve3(points, closed, 'centripetal');
  const P = [], S = [], U = [], T = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const p = curve.getPointAt(closed ? t % 1 : t);
    const tn = curve.getTangentAt(closed ? t % 1 : t);
    const s = new THREE.Vector3().crossVectors(tn, UP).normalize();
    const u = new THREE.Vector3().crossVectors(s, tn).normalize();
    P.push(p); S.push(s); U.push(u); T.push(tn);
  }
  const pos = [], nor = [], uv = [], idx = [];
  const corners = [[s0, u0], [s1, u0], [s1, u1], [s0, u1]];
  const faceN = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  for (let f = 0; f < 4; f++) {
    const c0 = corners[f], c1 = corners[(f + 1) % 4], fn = faceN[f];
    const start = pos.length / 3;
    for (let i = 0; i <= seg; i++) {
      for (const c of [c0, c1]) {
        const v = P[i].clone().addScaledVector(S[i], c[0]).addScaledVector(U[i], c[1]);
        pos.push(v.x, v.y, v.z);
        const n = S[i].clone().multiplyScalar(fn[0]).addScaledVector(U[i], fn[1]);
        nor.push(n.x, n.y, n.z);
        uv.push(i / seg, f / 4);
      }
      if (i < seg) {
        const a = start + i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  if (!closed) {
    for (const [i, sign] of [[0, -1], [seg, 1]]) {
      const start = pos.length / 3;
      corners.forEach((c) => {
        const v = P[i].clone().addScaledVector(S[i], c[0]).addScaledVector(U[i], c[1]);
        pos.push(v.x, v.y, v.z);
        nor.push(T[i].x * sign, T[i].y * sign, T[i].z * sign);
        uv.push(0, 0);
      });
      idx.push(start, start + 1, start + 2, start, start + 2, start + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return { geo, curve };
}

/** 曲線に沿った縦長の面（ガラスの柵・ガラスの壁） */
function curtain(points, y0, y1, seg = 80) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const pos = [], nor = [], uv = [], idx = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const p = curve.getPointAt(t);
    const tn = curve.getTangentAt(t);
    const n = new THREE.Vector3().crossVectors(tn, UP).normalize();
    const b = typeof y0 === 'function' ? y0(p) : y0;
    const top = typeof y1 === 'function' ? y1(p) : y1;
    pos.push(p.x, b, p.z, p.x, top, p.z);
    nor.push(n.x, n.y, n.z, n.x, n.y, n.z);
    uv.push(t * curve.getLength(), 0, t * curve.getLength(), top - b);
    if (i < seg) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

/** 段々の白い植え込み（[x, z] の点列） */
const PLANTERS = [
  { points: [[-16, 17.5], [-11, 15.5], [-7.6, 17.2], [-6.4, 21.5]], h: 1.0, thick: 0.45, len: 14 },
  { points: [[-17, 22.5], [-12, 21.2], [-9.3, 23.2], [-8.8, 27]], h: 0.5, thick: 0.4, len: 11 },
  { points: [[7.5, 23], [10.5, 17.5], [16, 13.5], [24, 12]], h: 1.4, thick: 0.45, len: 20 },
  { points: [[13, 9], [17.5, 5], [24, 3.5], [30, 3.2]], h: 3.0, thick: 0.45, len: 18 },
].map((p) => ({ ...p, base: Math.min(...p.points.map(([x, z]) => heightNear(x, z))) - 0.3 }));

function archMaterial(shared) {
  return new THREE.ShaderMaterial({
    uniforms: shared,
    side: THREE.DoubleSide,
    vertexShader: VS_WORLD,
    fragmentShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN; varying vec2 vUv;
      uniform float uArchFade;
      ${GLSL_WORLD}
      void main() {
        vec3 n = normalize(vN);
        vec3 v = normalize(cameraPosition - vW);
        if (dot(n, v) < 0.0) n = -n;
        float fr = pow(1.0 - max(dot(n, v), 0.0), 3.0);
        vec3 col = shade(vec3(0.90, 0.93, 0.92), n, vW);
        vec3 r = reflect(-v, n);
        vec3 ground = mix(vec3(0.36, 0.52, 0.28), vec3(0.62, 0.52, 0.28), uSeason.z);
        ground = mix(ground, SNOW * 0.85, uSeason.w);
        vec3 env = r.y > 0.0 ? skyColor(r) : mix(ground, ground * 1.4 + 0.1, smoothstep(-0.6, 0.0, r.y));
        col = mix(col, env, 0.18 + 0.5 * fr);
        col += pow(max(dot(r, uKeyDir), 0.0), 40.0) * 0.35;
        col = mix(col, shade(SNOW, n, vW), uSeason.w * smoothstep(0.6, 0.95, n.y));
        col = applyFog(col, vW);
        gl_FragColor = vec4(mix(fogTint(vW), col, uArchFade), 1.0);
      }`,
  });
}

function glowMaterial(shared, { halo = false, color = [0.86, 1.0, 0.9], intensity = 1.25 } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uColor: { value: new THREE.Color(...color) }, uI: { value: intensity } },
    side: THREE.DoubleSide,
    transparent: halo,
    depthWrite: !halo,
    blending: halo ? THREE.AdditiveBlending : THREE.NormalBlending,
    vertexShader: VS_WORLD,
    fragmentShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN; varying vec2 vUv;
      uniform vec3 uColor; uniform float uI, uArchFade;
      ${GLSL_WORLD}
      void main() {
        vec3 v = normalize(cameraPosition - vW);
        float facing = abs(dot(normalize(vN), v));
        float pulse = 0.9 + 0.1 * sin(uTime * 1.3 + vUv.x * 12.0);
        float dist = length(vW - cameraPosition);
        float fade = exp(-dist * uFogDensity * 0.8);
        ${halo
          ? 'float a = pow(facing, 2.0) * 0.32 * pulse * fade * uArchFade; gl_FragColor = vec4(uColor * a, a);'
          : 'vec3 c = uColor * uI * pulse; gl_FragColor = vec4(mix(fogTint(vW), mix(uMist, c, fade), uArchFade), 1.0);'}
      }`,
  });
}

function glassMaterial(shared, mode) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uMode: { value: mode } },
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    vertexShader: VS_WORLD,
    fragmentShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN; varying vec2 vUv;
      uniform float uMode, uArchFade;
      ${GLSL_WORLD}
      void main() {
        vec3 n = normalize(vN);
        vec3 v = normalize(cameraPosition - vW);
        if (dot(n, v) < 0.0) n = -n;
        float fr = pow(1.0 - max(dot(n, v), 0.0), 2.0);
        vec3 r = reflect(-v, n);
        vec3 env = r.y > 0.0 ? skyColor(r) : vec3(0.45, 0.6, 0.38);
        vec3 col = mix(vec3(0.82, 0.93, 0.9), env, 0.6);
        float a = 0.14 + fr * 0.45;
        if (uMode < 0.5) {
          vec2 g = abs(fract(vW.xz / vec2(6.0, 4.5)) - 0.5);
          float bar = smoothstep(0.484, 0.494, max(g.x, g.y));
          float streak = smoothstep(0.7, 1.0, sin((vW.x + vW.z * 0.6) * 0.18 + uTime * 0.05) * 0.5 + 0.5);
          col = mix(col, vec3(0.95, 0.98, 0.97), bar * 0.5);
          a = a + bar * 0.22 + streak * 0.1;
          col += streak * 0.12;
          // 冬は屋根に雪
          float sn = uSeason.w * smoothstep(0.35, 0.65, fbm(vW.xz * 0.35));
          col = mix(col, SNOW, sn * 0.9);
          a = mix(a, 0.9, sn * 0.85);
        } else {
          float rib = pow(abs(sin(vUv.x * 3.14159 * 2.2)), 6.0);
          float line = smoothstep(0.92, 1.0, abs(sin(vUv.x * 3.14159 * 1.1)));
          col += rib * 0.12 + line * 0.35;
          a += rib * 0.12 + line * 0.35;
          a *= smoothstep(0.0, 0.4, vUv.y);
        }
        col = applyFog(col, vW);
        gl_FragColor = vec4(col, clamp(a, 0.0, 0.9) * uArchFade);
      }`,
  });
}

function makeArchitecture(shared, R) {
  const out = [];
  const white = archMaterial(shared);
  const glow = glowMaterial(shared);
  const halo = glowMaterial(shared, { halo: true });
  const V = (x, y, z) => new THREE.Vector3(x, y, z);

  // ---- 頭上にかかる大きな曲線の屋根
  const roofPts = [V(-24, 15.2, 10), V(-8, 14.2, 2.5), V(8, 12.6, -0.5), V(19, 11.0, -0.5), V(24, 10.2, 5), V(23, 10.6, 18), V(10, 12.4, 26), V(-12, 14.6, 26), V(-27, 15.6, 19)];
  const frame = sweep(roofPts, { closed: true, s0: -1.0, s1: 1.0, u0: -0.45, u1: 0.45, seg: 240 });
  out.push(new THREE.Mesh(frame.geo, white));
  out.push(new THREE.Mesh(sweep(roofPts, { closed: true, s0: 1.0, s1: 1.12, u0: -0.47, u1: -0.33, seg: 240 }).geo, glow));
  out.push(new THREE.Mesh(sweep(roofPts, { closed: true, s0: 0.75, s1: 1.6, u0: -0.8, u1: 0.0, seg: 240 }).geo, halo));
  {
    const pts = frame.curve.getSpacedPoints(120);
    const c = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length);
    const pos = [c.x, c.y + 0.1, c.z], nor = [0, 1, 0], idx = [];
    pts.forEach((p, i) => {
      const q = p.clone().lerp(c, 0.04);
      pos.push(q.x, q.y + 0.1, q.z);
      nor.push(0, 1, 0);
      if (i > 0) idx.push(0, i, i + 1);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((pos.length / 3) * 2).fill(0), 2));
    g.setIndex(idx);
    const glass = new THREE.Mesh(g, glassMaterial(shared, 0));
    glass.renderOrder = 2;
    out.push(glass);
  }

  // ---- 右端：リブガラスの壁
  const colPts = [V(21.5, 0, -1.5), V(24.5, 0, -3.5), V(28.5, 0, -4.2), V(33, 0, -3.6)];
  const col = new THREE.Mesh(curtain(colPts, (p) => heightNear(p.x, p.z) - 0.5, (p) => 10.6 - (p.x - 21.5) * 0.02, 90), glassMaterial(shared, 1));
  col.renderOrder = 3;
  out.push(col);
  out.push(new THREE.Mesh(sweep(colPts.map((p) => V(p.x, heightNear(p.x, p.z) - 0.3, p.z)), { s0: -0.35, s1: 0.35, u0: 0, u1: 0.6 }).geo, white));

  // ---- 段々の白い植え込みと、縁の光るライン
  PLANTERS.forEach((p, i) => {
    const pts = p.points.map(([x, z]) => V(x, p.base, z));
    out.push(new THREE.Mesh(sweep(pts, { s0: -p.thick / 2, s1: p.thick / 2, u0: 0, u1: p.h, seg: 100 }).geo, white));
    out.push(new THREE.Mesh(sweep(pts, { s0: -p.thick / 2 - 0.9, s1: p.thick / 2, u0: p.h - 0.12, u1: p.h, seg: 100 }).geo, white));
    out.push(new THREE.Mesh(sweep(pts, { s0: p.thick / 2, s1: p.thick / 2 + 0.06, u0: p.h - 0.16, u1: p.h - 0.08, seg: 100 }).geo, glow));
    out.push(new THREE.Mesh(sweep(pts, { s0: p.thick / 2 - 0.2, s1: p.thick / 2 + 0.6, u0: p.h - 0.5, u1: p.h + 0.15, seg: 100 }).geo, halo));
    if (i === 3) {
      const rail = new THREE.Mesh(curtain(pts.map((v) => V(v.x, 0, v.z)), p.base + p.h, p.base + p.h + 1.3, 80), glassMaterial(shared, 1));
      rail.renderOrder = 3;
      out.push(rail);
    }
  });

  // ---- 植え込みの草と光る球（建築と一緒に動く）
  const rnd = (a, b) => a + (b - a) * R();
  const sh = [], orbs = [];
  PLANTERS.forEach((p) => {
    const curve = new THREE.CatmullRomCurve3(p.points.map(([x, z]) => new THREE.Vector3(x, 0, z)));
    const n = Math.round(p.len * 1.4);
    for (let i = 0; i <= n; i++) {
      const pt = curve.getPointAt(i / n);
      const tn = curve.getTangentAt(i / n);
      const side = new THREE.Vector3().crossVectors(tn, UP).normalize();
      const off = -(p.thick * 0.5 + 0.6 + R() * 1.2);
      sh.push({ x: pt.x + side.x * off, z: pt.z + side.z * off, y: p.base + p.h - 0.25, s: rnd(0.35, 0.6), ry: rnd(0, 6.28) });
    }
    const m = Math.round(p.len / 3.2);
    for (let i = 0; i <= m; i++) {
      const pt = curve.getPointAt((i + 0.5) / (m + 1));
      orbs.push([pt.x, p.base + p.h + 0.2, pt.z, rnd(0.1, 0.14)]);
    }
  });
  out.push(instanced(shrub(R), plantMaterial(shared, { flow: false }), sh));
  makeOrbMeshes(shared, orbs, { flow: false }).forEach((m) => out.push(m));
  out.forEach((m) => { m.frustumCulled = false; });
  return out;
}

/* ------------------------------------------------------------------ 光る球 */

function makeOrbs(shared, R) {
  const rnd = (a, b) => a + (b - a) * R();
  const list = [];
  // 歩道沿い（y は地面からの高さ）
  for (let i = 0; i < 24; i++) {
    const z = 22 - i * 7.5;
    const off = i % 2 ? 2.2 : -2.2;
    list.push([pathX(z) + off, 0.2, z, 0.13]);
  }
  while (list.length < Q.orbs) {
    const r = R();
    let x, z;
    if (r < 0.55) { x = rnd(12, 48); z = rnd(-5, -150); }
    else { x = rnd(-40, -5); z = rnd(-5, -150); }
    list.push([x, rnd(0.2, 0.6), z, rnd(0.14, 0.26)]);
  }
  return makeOrbMeshes(shared, list, { flow: true, win: [-152, 175] });
}

function makeOrbMeshes(shared, list, { flow, win = [-150, 170] }) {
  const N = list.length;
  const uniforms = { ...shared, uFlow: { value: flow ? 1 : 0 }, uWin: { value: new THREE.Vector2(...win) } };
  const FLOW = /* glsl */ `
    uniform float uFlow, uArchFade;
    uniform vec2 uWin;
    vec3 orbBase(vec3 ip, out float grow) {
      grow = 1.0;
      vec3 b = uFlow > 0.5 ? flowPos(ip, uWin, grow) : (modelMatrix * vec4(ip, 1.0)).xyz;
      b.y += sin(uTime * 1.1 + ip.x * 1.7 + ip.z) * 0.05;
      return b;
    }`;
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN;
      ${GLSL_WORLD}
      ${FLOW}
      void main() {
        mat4 im = mat4(1.0);
        #ifdef USE_INSTANCING
          im = instanceMatrix;
        #endif
        float grow;
        vec3 b = orbBase(im[3].xyz, grow);
        vec3 w = b + mat3(im) * position * grow;
        vW = w; vN = normalize(mat3(im) * normal);
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN;
      uniform float uFlow, uArchFade;
      ${GLSL_WORLD}
      void main() {
        vec3 v = normalize(cameraPosition - vW);
        float f = max(dot(normalize(vN), v), 0.0);
        vec3 c = mix(vec3(0.95, 1.0, 0.95), vec3(1.15, 1.12, 1.05), f);
        float dist = length(vW - cameraPosition);
        c = mix(uMist, c, exp(-dist * uFogDensity * 0.7));
        if (uFlow < 0.5) c = mix(fogTint(vW), c, uArchFade);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10), mat, N);
  const pos = new Float32Array(N * 3), size = new Float32Array(N);
  list.forEach(([x, y, z, r], i) => {
    _m.compose(_v.set(x, y, z), _q.identity(), _s.setScalar(r));
    mesh.setMatrixAt(i, _m);
    pos.set([x, y, z], i * 3);
    size[i] = r;
  });
  mesh.frustumCulled = false;

  // にじみ
  const hg = new THREE.BufferGeometry();
  hg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  hg.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  const haloMat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float aSize;
      varying float vA;
      ${GLSL_WORLD}
      ${FLOW}
      void main() {
        float grow;
        vec3 b = orbBase(position, grow);
        vec4 mv = viewMatrix * vec4(b, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(aSize * 6.0 * projectionMatrix[1][1] * 400.0 / -mv.z, 2.0, 70.0) * grow;
        vA = (0.75 + 0.25 * sin(uTime * 2.0 + b.x)) * exp(length(mv.xyz) * -0.004) * (uFlow > 0.5 ? 1.0 : uArchFade) * (1.0 + 0.3 * uSeason.w);
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = (exp(-d * d * 5.0) * 0.55 + exp(-d * d * 30.0) * 0.5) * vA;
        gl_FragColor = vec4(vec3(1.0, 0.97, 0.86) * a, a);
      }`,
  });
  const halo = new THREE.Points(hg, haloMat);
  halo.frustumCulled = false;
  halo.renderOrder = 5;
  return [mesh, halo];
}

/* ------------------------------------------------------------------ 季節の舞うもの（花びら・光の粒・落ち葉・雪） */

function makeFlakes(shared, R) {
  const N = Q.flakes;
  const pos = new Float32Array(N * 3), seed = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) {
    pos.set([-30 + R() * 60, -2 + R() * 20, -62 + R() * 72], i * 3);
    seed.set([R(), R(), R(), R()], i * 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const m = new THREE.ShaderMaterial({
    uniforms: shared,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uPxH;
      varying float vA;
      varying vec3 vC;
      varying float vRot;
      varying float vShape;
      ${GLSL_WORLD}
      void main() {
        vec4 s = uSeason;
        float fall = dot(s, vec4(0.55, -0.06, 1.0, 1.25)) * (0.6 + 0.8 * aSeed.x);
        float sway = dot(s, vec4(1.3, 0.7, 1.6, 0.6));
        vec3 p = position;
        p.y -= uTime * fall;
        p.x += sin(uTime * (0.4 + aSeed.y * 0.6) + aSeed.z * 20.0) * sway + uTime * 0.35 * (s.x + s.z);
        p.z += cos(uTime * (0.3 + aSeed.x * 0.5) + aSeed.w * 20.0) * sway * 0.6;
        // カメラのまわりの箱の中でくり返す
        vec3 mn = vec3(-30.0, -3.0, -62.0), box = vec3(60.0, 20.0, 72.0);
        vec3 rel = mod(p - cameraPosition - mn, box) + mn;
        vec3 w = cameraPosition + rel;
        vec4 mv = viewMatrix * vec4(w, 1.0);
        gl_Position = projectionMatrix * mv;
        float size = dot(s, vec4(0.09, 0.05, 0.13, 0.06)) * (0.7 + 0.6 * aSeed.y);
        gl_PointSize = clamp(size * projectionMatrix[1][1] * uPxH * 0.5 / -mv.z, 1.0, 28.0);
        // 季節ごとの数・色
        float amount = dot(s, vec4(0.75, 0.45, 0.8, 1.0));
        float show = step(aSeed.w, amount);
        float edge = smoothstep(-62.0, -50.0, rel.z) * smoothstep(10.0, 4.0, rel.z) * smoothstep(-3.0, -1.0, rel.y) * smoothstep(17.0, 14.0, rel.y);
        vA = show * edge * (0.65 + 0.35 * aSeed.z) * (1.0 - smoothstep(30.0, 60.0, -mv.z) * 0.6) * smoothstep(2.0, 5.0, -mv.z);
        vec3 petal = mix(vec3(1.0, 0.78, 0.86), vec3(1.0, 0.92, 0.95), aSeed.x);
        vec3 mote = vec3(1.0, 0.96, 0.66) * (1.2 + 0.5 * sin(uTime * 3.0 + aSeed.z * 30.0));
        vec3 leaf = aSeed.x < 0.4 ? vec3(0.82, 0.30, 0.10) : (aSeed.x < 0.75 ? vec3(0.92, 0.58, 0.16) : vec3(0.86, 0.74, 0.26));
        vec3 snow = vec3(1.0);
        vC = petal * s.x + mote * s.y + leaf * s.z + snow * s.w;
        vRot = uTime * (1.0 + aSeed.y * 2.0) + aSeed.z * 6.28;
        vShape = s.x + s.z; // 花びら・落ち葉は細長く回転
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      varying vec3 vC;
      varying float vRot;
      varying float vShape;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        float c = cos(vRot), sn = sin(vRot);
        q = vec2(c * q.x - sn * q.y, sn * q.x + c * q.y);
        vec2 e = mix(vec2(1.0), vec2(1.0, 2.2), vShape);
        float d = length(q * e) * 2.0;
        float a = smoothstep(1.0, 0.55, d) * vA;
        if (a < 0.01) discard;
        gl_FragColor = vec4(vC, a);
      }`,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  pts.renderOrder = 6;
  return pts;
}

/* ------------------------------------------------------------------ 霧の層 */

function makeMist(shared) {
  const mat = new THREE.ShaderMaterial({
    uniforms: shared,
    transparent: true,
    depthWrite: false,
    vertexShader: VS_WORLD,
    fragmentShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN; varying vec2 vUv;
      ${GLSL_WORLD}
      void main() {
        vec2 p = vW.xz * 0.012 + vec2(uTime * 0.01, uTime * 0.003);
        float n = fbm(p + fbm(p * 1.7 - uTime * 0.004));
        float dist = length(vW - cameraPosition);
        float edge = smoothstep(0.0, 0.25, vUv.x) * smoothstep(1.0, 0.75, vUv.x) * smoothstep(0.0, 0.3, vUv.y) * smoothstep(1.0, 0.7, vUv.y);
        float a = smoothstep(0.3, 0.75, n) * edge * smoothstep(30.0, 80.0, dist) * mix(0.7, 0.85, uSeason.w);
        vec3 c = mix(uMist, skyColor(normalize(vW - cameraPosition)), 0.3);
        gl_FragColor = vec4(c, a);
      }`,
  });
  const group = new THREE.Group();
  [[-1.2, -105], [0.6, -135], [2.4, -170], [5, -205]].forEach(([y, z], i) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(760, 220), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(-40 + i * 20, y, z);
    m.renderOrder = 4;
    m.frustumCulled = false;
    group.add(m);
  });
  return group;
}

/* ------------------------------------------------------------------ 仕上げ（光芒・周辺減光・登場フェード） */

function makePost(shared) {
  const uniforms = {
    uTime: shared.uTime,
    uSun: { value: new THREE.Vector2(0.1, 0.5) },
    uAspect: { value: 16 / 9 },
    uIntro: { value: 0 },
    uRays: { value: 1 },
    uSunCol: shared.uSunCol,
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform vec2 uSun; uniform float uAspect, uIntro, uTime, uRays; uniform vec3 uSunCol;
      ${GLSL_NOISE}
      void main() {
        vec2 d = vUv - uSun; d.x *= uAspect;
        float r = length(d);
        float ang = atan(d.y, d.x);
        float rays = 0.55 + 0.45 * noise(vec2(ang * 9.0, uTime * 0.07));
        rays *= 0.6 + 0.4 * noise(vec2(ang * 23.0, -uTime * 0.05));
        float glow = (exp(-r * 4.5) * 0.22 + rays * exp(-r * 2.4) * 0.11) * uRays;
        vec3 add = mix(vec3(1.0, 0.88, 0.68), uSunCol, 0.5) * glow;
        float vig = smoothstep(0.5, 1.3, length((vUv - 0.5) * vec2(uAspect, 1.0))) * 0.28;
        float e = uIntro * uIntro * (3.0 - 2.0 * uIntro);
        vec3 cream = vec3(0.93, 0.94, 0.91);
        float a = 1.0 - (1.0 - vig) * e;
        gl_FragColor = vec4(add * e + cream * (1.0 - e), a);
      }`,
  });
  const scene = new THREE.Scene();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  scene.add(quad);
  return { scene, camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), uniforms };
}

/* ------------------------------------------------------------------ 「FOR THE NEXT」 */

async function makeTitle(el) {
  try { await document.fonts.load('300 40px Inter'); } catch (e) { /* フォントが無くても続行 */ }
  const PAD = 40;
  const uniforms = {
    uText: { value: null },
    uTime: { value: 0 },
    uReveal: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uMotion: { value: REDUCED ? 0 : 1 },
    uFade: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uText;
      uniform float uTime, uReveal, uMotion, uFade;
      uniform vec2 uRes;
      varying vec2 vUv;
      ${GLSL_NOISE}
      void main() {
        vec2 px = vUv * uRes;
        vec4 t = texture2D(uText, vUv);
        float a = t.r, glow = t.g;
        float front = vUv.x * 0.8 + fbm(px * 0.02) * 0.25;
        float vis = smoothstep(front - 0.08, front + 0.02, uReveal);
        float edge = smoothstep(front - 0.2, front - 0.04, uReveal) * (1.0 - vis);
        float cyc = fract(uTime / 8.0);
        float sx = mix(-0.4, 1.4, smoothstep(0.0, 0.45, cyc));
        float sweep = exp(-pow((vUv.x - sx + (vUv.y - 0.5) * 0.4) * 6.0, 2.0)) * uMotion;
        vec3 col = mix(vec3(1.0), vec3(1.0, 0.95, 0.82), sweep * 0.6) + sweep * 0.35;
        float textA = a * vis;
        float shadow = smoothstep(0.0, 0.7, glow) * 0.42 * vis;
        float halo = glow * (0.10 + sweep * 0.45) * vis;
        vec3 edgeCol = vec3(0.9, 1.0, 0.92) * edge * (glow * 1.2 + a * 0.6);
        vec3 rgb = col * textA + vec3(1.0, 0.96, 0.85) * halo + edgeCol + vec3(0.02, 0.05, 0.03) * shadow * (1.0 - textA);
        float alpha = clamp(textA + shadow * (1.0 - textA) + halo * 0.5 + edge * glow * 0.6, 0.0, 1.0);
        gl_FragColor = vec4(rgb, alpha) * uFade;
      }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(-0.5, -0.5, 0), mat);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const camera = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
  let texture = null, key = '', bw = 1, bh = 1;

  /** 文字の画像を作る（大きさが変わった時だけ） */
  function layout(W, H) {
    camera.right = W;
    camera.top = H;
    camera.updateProjectionMatrix();
    const cs = getComputedStyle(el);
    const size = parseFloat(cs.fontSize) || 48;
    const track = parseFloat(cs.letterSpacing) || 0;
    bw = el.offsetWidth;
    bh = el.offsetHeight;
    const w = Math.ceil(bw + PAD * 2), h = Math.ceil(bh + PAD * 2);
    uniforms.uRes.value.set(w, h);
    const k = [w, h, size, track, cs.fontWeight, el.textContent].join('|');
    if (k === key) return;
    key = k;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
    const text = el.textContent.trim();
    const font = `${cs.fontWeight} ${size}px ${cs.fontFamily}`;
    const draw = (blur) => {
      const c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      const ctx = c.getContext('2d');
      ctx.scale(dpr, dpr);
      if (blur) ctx.filter = `blur(${blur}px)`;
      ctx.fillStyle = '#fff';
      ctx.font = font;
      ctx.textBaseline = 'middle';
      const chars = [...text];
      const widths = chars.map((ch2) => ctx.measureText(ch2).width);
      const total = widths.reduce((a, b) => a + b, 0) + track * (chars.length - 1);
      let x = w / 2 - total / 2;
      chars.forEach((ch2, i) => { ctx.fillText(ch2, x, h / 2 + size * 0.04); x += widths[i] + track; });
      return ctx.getImageData(0, 0, cw, ch).data;
    };
    const sharp = draw(0);
    const soft = draw(Math.max(6, size * 0.22));
    const data = new Uint8Array(cw * ch * 4);
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const i = (y * cw + x) * 4;
        const o = ((ch - 1 - y) * cw + x) * 4;
        data[o] = sharp[i + 3];
        data[o + 1] = soft[i + 3];
        data[o + 3] = 255;
      }
    }
    if (texture) texture.dispose();
    texture = new THREE.DataTexture(data, cw, ch, THREE.RGBAFormat);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    uniforms.uText.value = texture;
  }
  /** HTMLの文字（左右へ流れる動きを含む）に重ねる */
  function follow(W, H) {
    const hr = header.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const sc = bw ? r.width / bw : 1;
    const cx = r.left + r.width / 2 - hr.left, cy = r.top + r.height / 2 - hr.top;
    const w = (bw + PAD * 2) * sc, h = (bh + PAD * 2) * sc;
    quad.position.set(cx + w / 2, H - cy + h / 2, 0);
    quad.scale.set(w, h, 1);
    uniforms.uFade.value = parseFloat(el.style.opacity || '1');
  }
  return { scene, camera, uniforms, layout, follow };
}

/* ------------------------------------------------------------------ 起動（定数がすべて定義された後） */

if (header) {
  start().catch((e) => {
    console.warn('[hero-scene]', e);
    restore();
  });
} else {
  root.classList.remove('hero-pending');
}
