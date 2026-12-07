/**
 * トップ（header）の背景を WebGL の3D空間で描く
 *
 *  - 写真（images/top.jpg）の代わりに、丘・木・朝霧・朝日・白いガラス建築・光る球をリアルタイムに描画
 *  - カメラはゆっくり漂い、マウスで少し視点が動き、スクロールで少し前へ進む
 *  - 「FOR THE NEXT」も同じ WebGL で描画（HTMLの文字は読み上げ・検索用にそのまま残す）
 *  - 画面外・タブ非表示では停止。重い端末では解像度を自動で下げる
 *  - 「視差効果を減らす」設定では静止画として1枚だけ描画
 *  - WebGL が使えない・途中で失敗した場合は、元の写真の背景に戻す
 */
import * as THREE from 'three';

const root = document.documentElement;
const header = document.querySelector('body > header');
const catchEl = header && header.querySelector('.hero-catch');


function restore() {
  root.classList.remove('hero-pending', 'hero-ready');
  if (catchEl) catchEl.classList.remove('is-fx');
  if (header) header.querySelectorAll(':scope > .hero-canvas').forEach((c) => c.remove());
}

/* ------------------------------------------------------------------ 設定 */

const MOBILE = window.matchMedia('(max-width: 768px)').matches
  || (window.matchMedia('(pointer: coarse)').matches && Math.min(window.innerWidth, window.innerHeight) < 820);
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const Q = MOBILE
  ? { cols: 110, rows: 120, trees: 0.55, shrubs: 0.5, orbs: 46, dust: 110, maxDpr: 1.5, minDpr: 0.75 }
  : { cols: 190, rows: 170, trees: 1, shrubs: 1, orbs: 90, dust: 240, maxDpr: 1.75, minDpr: 1 };

const SUN_DIR = new THREE.Vector3(-0.53, 0.028, -0.85).normalize(); // 左手の地平線すれすれの朝日
const KEY_DIR = new THREE.Vector3(-0.35, 0.8, 0.45).normalize(); // 全体を照らす柔らかい光
const CAM_Z = 30;

/* ------------------------------------------------------------------ 乱数・ノイズ（JS側：地形と配置用） */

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
function hash2(x, y) {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return h - Math.floor(h);
}
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function fbm(x, y, oct = 5) {
  let s = 0, a = 0.5;
  for (let i = 0; i < oct; i++) {
    s += a * vnoise(x, y);
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 9.2;
    a *= 0.5;
  }
  return s;
}
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 地形の高さ（x：左右、z：奥がマイナス） */
function heightAt(x, z) {
  let h = (fbm(x * 0.012, z * 0.012, 4) - 0.5) * 6;
  h += (fbm(x * 0.06 + 40, z * 0.06, 3) - 0.5) * 1.2;
  h *= 1 - 0.65 * smooth(-10, 25, z); // 手前は穏やかに
  h *= 1 - 0.6 * Math.exp(-((z + 120) ** 2) / (2 * 60 * 60)) * (1 - smooth(5, 30, x)); // 谷は平らに
  h -= 3.2 * Math.exp(-((z + 110) ** 2) / (2 * 50 * 50)) * (1 - smooth(5, 35, x)); // 霧のたまる谷
  h += 11 * smooth(10, 42, x) * Math.exp(-((z + 45) ** 2) / (2 * 40 * 40)); // 右手の丘
  h += 30 * Math.exp(-((x + 30) ** 2) / (2 * 80 * 80) - ((z + 235) ** 2) / (2 * 40 * 40)); // 遠くの丘
  h += smooth(-200, -290, z) * (8 + 14 * fbm(x * 0.008 + 5, 2.0, 3)); // 奥の稜線
  return h;
}

/* ------------------------------------------------------------------ GLSL 共通部品 */

const GLSL_NOISE = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; } return v; }
`;

const GLSL_WORLD = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uKeyDir;
uniform float uTime;
uniform float uFogDensity;
${GLSL_NOISE}
vec3 skyColor(vec3 d) {
  float y = max(d.y, -0.05);
  vec3 hor = vec3(0.96, 0.93, 0.85);
  vec3 mid = vec3(0.70, 0.81, 0.90);
  vec3 top = vec3(0.40, 0.60, 0.83);
  vec3 c = mix(hor, mid, smoothstep(0.0, 0.16, y));
  c = mix(c, top, smoothstep(0.12, 0.75, y));
  float s = max(dot(d, uSunDir), 0.0);
  c += vec3(1.0, 0.80, 0.52) * (pow(s, 9.0) * 0.2 + pow(s, 60.0) * 0.38);
  return c;
}
const vec3 MIST = vec3(0.95, 0.95, 0.91);
vec3 applyFog(vec3 col, vec3 wp) {
  vec3 d = wp - cameraPosition;
  float dist = length(d);
  vec3 dir = d / max(dist, 1e-4);
  float f = 1.0 - exp(-dist * uFogDensity);
  col = mix(col, skyColor(normalize(vec3(dir.x, max(dir.y, 0.0) * 0.4 + 0.015, dir.z))), f);
  // 低い所にたまる朝霧（ゆっくり流れる）
  float m = exp(-max(wp.y + 1.2, 0.0) * 0.26) * smoothstep(22.0, 120.0, dist);
  m *= 0.5 + 0.65 * fbm(wp.xz * 0.014 + vec2(uTime * 0.012, uTime * 0.004));
  return mix(col, MIST, clamp(m * 0.85, 0.0, 0.93));
}
vec3 shade(vec3 albedo, vec3 n, vec3 wp) {
  float wrap = max((dot(n, uKeyDir) + 0.45) / 1.45, 0.0);
  vec3 amb = mix(vec3(0.42, 0.50, 0.42), vec3(0.74, 0.83, 0.93), n.y * 0.5 + 0.5);
  vec3 col = albedo * (amb * 0.58 + vec3(1.0, 0.95, 0.84) * wrap * 0.6);
  vec3 v = normalize(cameraPosition - wp);
  float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0) * (0.5 + 0.5 * dot(-v, uSunDir));
  return col + vec3(1.0, 0.85, 0.6) * rim * 0.14;
}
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

  const shared = {
    uSunDir: { value: SUN_DIR },
    uKeyDir: { value: KEY_DIR },
    uTime: { value: 0 },
    uFogDensity: { value: 0.0031 },
  };
  const R = rng(1933);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.3, 1400);
  const groundY = heightAt(0, CAM_Z);

  scene.add(makeSky(shared));
  scene.add(makeTerrain(shared));
  makeRidges(shared).forEach((m) => scene.add(m));
  makeTrees(shared, R).forEach((m) => scene.add(m));
  const arch = makeArchitecture(shared);
  arch.forEach((m) => scene.add(m));
  const orbs = makeOrbs(shared, R);
  orbs.forEach((m) => scene.add(m));
  scene.add(makeMist(shared));
  const dust = makeDust(shared, R);
  scene.add(dust);

  // ---- 画面全体の仕上げ（光芒・周辺減光・登場時のフェード）
  const post = makePost(shared);
  // ---- 「FOR THE NEXT」
  const title = catchEl ? await makeTitle(catchEl, shared) : null;

  // ---- サイズ
  let W = 0, H = 0, dpr = Math.min(window.devicePixelRatio || 1, Q.maxDpr);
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
    camera.fov = Math.min(THREE.MathUtils.radToDeg(vfov), 86);
    camera.updateProjectionMatrix();
    post.uniforms.uAspect.value = aspect;
    if (title) title.layout(W, H);
  };

  header.prepend(canvas);
  resize();

  // ---- 入力
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  if (!REDUCED) {
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const r = header.getBoundingClientRect();
      if (e.clientY > r.bottom) return;
      mouse.tx = (e.clientX - r.left) / r.width * 2 - 1;
      mouse.ty = (e.clientY - r.top) / r.height * 2 - 1;
    }, { passive: true });
  }

  // ---- カメラ
  const pos = new THREE.Vector3();
  const target = new THREE.Vector3();
  const sunPt = new THREE.Vector3();
  const updateCamera = (t, intro) => {
    const e = 1 - Math.pow(1 - intro, 3);
    const rect = header.getBoundingClientRect();
    const sp = REDUCED ? 0 : Math.min(1, Math.max(0, -rect.top / Math.max(1, rect.height)));
    mouse.x += (mouse.tx - mouse.x) * 0.04;
    mouse.y += (mouse.ty - mouse.y) * 0.04;
    const drift = REDUCED ? 0 : 1;
    pos.set(
      Math.sin(t * 0.07) * 0.9 * drift + (MOBILE ? 1.5 : 0),
      groundY + 3.3 + (1 - e) * 2.6 + Math.sin(t * 0.11) * 0.18 * drift + sp * 1.2,
      CAM_Z + (1 - e) * 10 - sp * 7,
    );
    target.set(-2 + mouse.x * 5 + (MOBILE ? 2 : 0), groundY + 4.6 - mouse.y * 2.4 + sp * 3, -60);
    camera.position.copy(pos);
    camera.lookAt(target);
    camera.updateMatrixWorld();
    // 太陽の画面上の位置（光芒用）
    sunPt.copy(SUN_DIR).multiplyScalar(600).add(pos).project(camera);
    post.uniforms.uSun.value.set(sunPt.x * 0.5 + 0.5, sunPt.y * 0.5 + 0.5);
  };

  // ---- 描画
  const render = (t, intro) => {
    shared.uTime.value = t;
    post.uniforms.uIntro.value = intro;
    updateCamera(t, intro);
    scene.children[0].position.copy(camera.position); // 空はカメラに追従
    renderer.clear();
    renderer.render(scene, camera);
    renderer.render(post.scene, post.camera);
    if (title) {
      title.uniforms.uTime.value = t;
      title.uniforms.uReveal.value = REDUCED ? 1.3 : Math.min(1.3, Math.max(0, (t - 0.9) / 2.0));
      renderer.render(title.scene, title.camera);
    }
  };

  // 最初の1枚を描いてから、写真の背景を外す
  render(REDUCED ? 30 : 0, REDUCED ? 1 : 0);
  root.classList.add('hero-ready');
  if (catchEl && title) catchEl.classList.add('is-fx');

  if (REDUCED) {
    let rt;
    new ResizeObserver(() => {
      clearTimeout(rt);
      rt = setTimeout(() => { resize(); render(30, 1); }, 150);
    }).observe(header);
    return;
  }

  let visible = true, running = false, t0 = -1, last = 0;
  let acc = 0, frames = 0; // 自動画質調整
  const frame = (now) => {
    if (!running) return;
    requestAnimationFrame(frame);
    if (t0 < 0) { t0 = now; last = now; }
    const dt = now - last;
    last = now;
    const t = (now - t0) / 1000;
    render(t, Math.min(1, t / 3.4));
    if (t > 1.5 && dt < 250) {
      acc += dt;
      frames++;
      if (frames >= 90) {
        const avg = acc / frames;
        if (avg > 24 && dpr > Q.minDpr) { dpr = Math.max(Q.minDpr, dpr - 0.25); resize(); }
        acc = 0;
        frames = 0;
      }
    }
  };
  const update = () => {
    const should = visible && !document.hidden;
    if (should && !running) {
      running = true;
      last = performance.now();
      requestAnimationFrame((n) => { if (t0 >= 0) t0 += n - last; last = n; frame(n); });
    }
    if (!should) running = false;
  };
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; update(); }).observe(header);
  document.addEventListener('visibilitychange', update);
  let rt;
  new ResizeObserver(() => {
    clearTimeout(rt);
    rt = setTimeout(() => { resize(); if (!running) render(shared.uTime.value, 1); }, 120);
  }).observe(header);
  update();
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
        c += vec3(1.0, 0.96, 0.86) * smoothstep(0.9991, 0.99965, s) * 1.2;
        // 薄い巻雲
        vec2 p = d.xz / max(d.y + 0.08, 0.05);
        float cl = smoothstep(0.55, 0.85, fbm(p * vec2(0.6, 2.2) + vec2(uTime * 0.006, 0.0)));
        c = mix(c, vec3(1.0, 0.98, 0.95), cl * 0.28 * smoothstep(0.02, 0.2, d.y));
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

/* ------------------------------------------------------------------ 地形 */

function makeTerrain(shared) {
  const cols = Q.cols, rows = Q.rows;
  const pos = new Float32Array((cols + 1) * (rows + 1) * 3);
  const nor = new Float32Array(pos.length);
  let k = 0;
  const e = 0.6;
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    const z = 62 - 395 * Math.pow(t, 1.65); // 手前ほど細かく
    for (let i = 0; i <= cols; i++) {
      const u = i / cols * 2 - 1;
      const x = Math.sign(u) * Math.pow(Math.abs(u), 1.5) * 480; // 中央ほど細かく
      const y = heightAt(x, z);
      pos[k] = x; pos[k + 1] = y; pos[k + 2] = z;
      const dx = heightAt(x + e, z) - heightAt(x - e, z);
      const dz = heightAt(x, z + e) - heightAt(x, z - e);
      const n = new THREE.Vector3(-dx, 2 * e, -dz).normalize();
      nor[k] = n.x; nor[k + 1] = n.y; nor[k + 2] = n.z;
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
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((cols + 1) * (rows + 1) * 2), 2));
  geo.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: VS_WORLD,
    fragmentShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN; varying vec2 vUv;
      ${GLSL_WORLD}
      void main() {
        vec3 n = normalize(vN);
        float g1 = fbm(vW.xz * 0.045);
        float g2 = noise(vW.xz * 0.7);
        vec3 grass = mix(vec3(0.27, 0.43, 0.17), vec3(0.47, 0.62, 0.27), g1);
        grass = mix(grass, vec3(0.34, 0.52, 0.20), g2 * 0.35);
        grass = mix(grass, vec3(0.56, 0.62, 0.36), smoothstep(0.6, 0.82, fbm(vW.xz * 0.02 + 3.0)) * 0.4);
        // 近くの芝のきめ
        float dist = length(vW - cameraPosition);
        grass *= 1.0 - (noise(vW.xz * 4.0) - 0.5) * 0.22 * (1.0 - smoothstep(10.0, 40.0, dist));
        vec3 col = shade(grass, n, vW);
        gl_FragColor = vec4(applyFog(col, vW), 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

/** 奥の稜線と森のシルエット（遠くの層ほど霞む） */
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
        col *= 0.9 + 0.2 * noise(vW.xy * vec2(0.3, 0.8));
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

/* ------------------------------------------------------------------ 木 */

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** 複数の形を1つにまとめる（色と揺れの強さを頂点ごとに持たせる） */
function mergeParts(parts) {
  let n = 0;
  const geos = parts.map((p) => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo;
    g.applyMatrix4(p.matrix);
    n += g.attributes.position.count;
    return g;
  });
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), sway = new Float32Array(n);
  let o = 0;
  geos.forEach((g, i) => {
    const c = parts[i].color;
    const cnt = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    for (let v = 0; v < cnt; v++) {
      col.set(c, (o + v) * 3);
      sway[o + v] = parts[i].sway;
    }
    o += cnt;
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSway', new THREE.BufferAttribute(sway, 1));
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
  return { geo, matrix: m };
}

function jitterColor(R, base, amt) {
  return base.map((c) => Math.max(0, c * (1 + (R() - 0.5) * amt)));
}

/** 傘のように広がるアカシア風の木 */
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
    const s = rad * (i === 0 ? 0.62 : 0.4 + R() * 0.18);
    const g = new THREE.IcosahedronGeometry(1, 1);
    const m = new THREE.Matrix4().compose(
      end.clone().add(new THREE.Vector3(0, s * flat * 0.4, 0)),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(R() * 0.2, R() * 6, R() * 0.2)),
      new THREE.Vector3(s, s * flat, s),
    );
    parts.push({ geo: g, matrix: m, color: jitterColor(R, leaf, 0.25), sway: 1 });
  }
  return mergeParts(parts);
}

/** 針葉樹 */
function treeConifer(R, { H = 8 } = {}) {
  const parts = [];
  parts.push({ ...branch(new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(0, H * 0.35, 0), H * 0.03, H * 0.02), color: [0.28, 0.22, 0.17], sway: 0 });
  const tiers = 3;
  for (let i = 0; i < tiers; i++) {
    const r = H * (0.26 - i * 0.06);
    const h = H * (0.42 - i * 0.06);
    const y = H * (0.22 + i * 0.22) + h / 2;
    const g = new THREE.ConeGeometry(r, h, 7, 1, true);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(0, y, 0), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
    parts.push({ geo: g, matrix: m, color: jitterColor(R, [0.09, 0.21, 0.12], 0.2), sway: 0.6 });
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
    });
  }
  return mergeParts(parts);
}

function grassTuft(R) {
  const parts = [];
  for (let i = 0; i < 5; i++) {
    const h = 0.4 + R() * 0.45;
    const g = new THREE.ConeGeometry(0.06, h, 3, 1, true);
    const a = (i / 5) * Math.PI * 2;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(Math.cos(a) * 0.12, h / 2, Math.sin(a) * 0.12),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35)),
      new THREE.Vector3(1, 1, 1),
    );
    parts.push({ geo: g, matrix: m, color: jitterColor(R, [0.26, 0.44, 0.16], 0.35), sway: 0.5 });
  }
  return mergeParts(parts);
}

function plantMaterial(shared) {
  return new THREE.ShaderMaterial({
    uniforms: shared,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec3 aCol;
      attribute float aSway;
      uniform float uTime;
      varying vec3 vW; varying vec3 vN; varying vec3 vCol; varying float vLeaf;
      void main() {
        mat4 im = mat4(1.0);
        #ifdef USE_INSTANCING
          im = instanceMatrix;
        #endif
        mat4 mm = modelMatrix * im;
        vec4 w = mm * vec4(position, 1.0);
        vec3 ip = (mm * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float sw = aSway * (sin(uTime * 0.8 + ip.x * 0.37 + ip.z * 0.21) * 0.6 + sin(uTime * 1.9 + ip.z) * 0.25) * 0.035 * max(position.y, 0.0);
        w.x += sw; w.z += sw * 0.4;
        vW = w.xyz;
        vN = normalize(mat3(mm) * normal);
        vCol = aCol; vLeaf = aSway;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN; varying vec3 vCol; varying float vLeaf;
      ${GLSL_WORLD}
      void main() {
        vec3 n = normalize(vN);
        if (!gl_FrontFacing) n = -n;
        float leaf = step(0.45, vLeaf);
        vec3 alb = vCol * (0.82 + 0.36 * noise(vW.xz * 1.6 + vW.y * 1.3));
        float ao = mix(1.0, 0.5 + 0.5 * smoothstep(-0.7, 0.8, n.y), leaf);
        vec3 col = shade(alb, n, vW) * ao;
        vec3 v = normalize(vW - cameraPosition);
        col += alb * vec3(1.0, 0.9, 0.6) * pow(max(dot(v, uSunDir), 0.0), 6.0) * 0.45 * leaf;
        gl_FragColor = vec4(applyFog(col, vW), 1.0);
      }`,
  });
}

function instanced(geo, mat, list) {
  const mesh = new THREE.InstancedMesh(geo, mat, list.length);
  list.forEach((p, i) => {
    _q.setFromEuler(new THREE.Euler(p.tx || 0, p.ry || 0, p.tz || 0));
    _s.setScalar(p.s);
    _m.compose(_v.set(p.x, p.y !== undefined ? p.y : heightAt(p.x, p.z), p.z), _q, _s);
    mesh.setMatrixAt(i, _m);
  });
  mesh.frustumCulled = false;
  return mesh;
}

function makeTrees(shared, R) {
  const mat = plantMaterial(shared);
  const out = [];
  const rnd = (a, b) => a + (b - a) * R();
  const tilt = () => ({ tx: rnd(-0.05, 0.05), tz: rnd(-0.06, 0.06), ry: rnd(0, 6.28) });

  // 傘型（手前左の大きな木・草原にぽつんと立つ木・遠景）
  const umbrellaA = [
    { x: -23, z: 5, s: 2.3 },
    { x: -27, z: -6, s: 1.6 },
    { x: -13, z: -24, s: 1.05 },
    { x: -40, z: -58, s: 1.1 },
    { x: -9, z: -78, s: 0.85 },
    { x: 9, z: -102, s: 0.8 },
  ];
  const nA = Math.round(26 * Q.trees);
  for (let i = 0; i < nA; i++) {
    const x = rnd(-160, 120), z = rnd(-60, -200);
    if (Math.abs(x) < 10 && z > -110) continue;
    umbrellaA.push({ x, z, s: rnd(0.65, 1.15) });
  }
  const gA = treeUmbrella(R, { H: 6, rad: 4.2, pads: 6 });
  out.push(instanced(gA, mat, umbrellaA.map((p) => ({ ...p, ...tilt() }))));

  // 右手の丘の背の高い木
  const tall = [];
  const nT = Math.round(16 * Q.trees);
  for (let i = 0; i < nT; i++) {
    const x = rnd(18, 55), z = rnd(-12, -85);
    tall.push({ x, z, s: rnd(1.25, 1.9) });
  }
  tall.push({ x: 32, z: 2, s: 2.1 }, { x: 40, z: -8, s: 1.8 });
  const gT = treeUmbrella(R, { H: 10, rad: 3.6, forkH: 0.6, flat: 0.5, pads: 7, leaf: [0.19, 0.35, 0.15] });
  out.push(instanced(gT, mat, tall.map((p) => ({ ...p, ...tilt() }))));

  // 針葉樹（遠くの丘のふもと・右手の丘・地平線の森）
  const con = [];
  const nC = Math.round(220 * Q.trees);
  for (let i = 0; i < nC; i++) {
    const r = R();
    let x, z, s;
    if (r < 0.4) { x = rnd(-200, 90); z = rnd(-170, -215); s = rnd(0.6, 1.1); if (vnoise(x * 0.04, z * 0.04) < 0.55) continue; }
    else if (r < 0.62) { x = rnd(22, 70); z = rnd(-25, -95); s = rnd(1.0, 1.7); }
    else { x = rnd(-260, 200); z = rnd(-230, -290); s = rnd(1.4, 2.6); if (vnoise(x * 0.03 + 5, z * 0.03) < 0.4) continue; }
    con.push({ x, z, s, ry: rnd(0, 6.28) });
  }
  out.push(instanced(treeConifer(R, { H: 8 }), mat, con));

  // 低木
  const sh = [];
  const nS = Math.round(200 * Q.shrubs);
  for (let i = 0; i < nS; i++) {
    const r = R();
    let x, z;
    if (r < 0.3) { x = rnd(-34, -8); z = rnd(-30, 2); }
    else if (r < 0.4) { x = rnd(-30, 30); z = rnd(-60, -15); if (Math.abs(x - pathX(z)) < 4) continue; }
    else { x = rnd(14, 50); z = rnd(-10, -70); }
    sh.push({ x, z, s: rnd(0.3, 0.75), ry: rnd(0, 6.28) });
  }
  // 段々の植え込み（建築の上）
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
  });
  out.push(instanced(shrub(R), mat, sh));

  // 手前の草の茂み（細い葉を数枚組み合わせた房）
  const tufts = [];
  const nG = Math.round(2600 * Q.shrubs);
  for (let i = 0; i < nG; i++) {
    const x = rnd(-30, 30), z = rnd(-12, 27);
    if (Math.abs(x - pathX(z)) < 1.4) continue;
    if (vnoise(x * 0.25, z * 0.25) < 0.35) continue;
    tufts.push({ x, z, y: heightAt(x, z) - 0.05, s: rnd(0.35, 0.8), ry: rnd(0, 6.28) });
  }
  out.push(instanced(grassTuft(R), mat, tufts));
  return out;
}

/* ------------------------------------------------------------------ 白いガラス建築 */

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

/** 曲線に沿った縦長の面（ガラスの柵・ガラスの柱） */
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

/** 歩道の中心線（手前から奥へ緩やかに曲がる） */
const PATH_PTS = [[4, 34], [2.5, 22], [-1.5, 10], [-2.5, -2], [1.5, -16], [6, -32], [7, -52]];
const pathCurve = new THREE.CatmullRomCurve3(PATH_PTS.map(([x, z]) => new THREE.Vector3(x, 0, z)));
function pathX(z) {
  // z から大まかな x を求める（低木を避けるため）
  let best = 0, bd = 1e9;
  for (let i = 0; i <= 60; i++) {
    const p = pathCurve.getPointAt(i / 60);
    const d = Math.abs(p.z - z);
    if (d < bd) { bd = d; best = p.x; }
  }
  return best;
}

/** 段々の白い植え込み（[x, z] の点列） */
const PLANTERS = [
  { points: [[-16, 17.5], [-11, 15.5], [-7.6, 17.2], [-6.4, 21.5]], h: 1.0, thick: 0.45, len: 14 },
  { points: [[-17, 22.5], [-12, 21.2], [-9.3, 23.2], [-8.8, 27]], h: 0.5, thick: 0.4, len: 11 },
  { points: [[7.5, 23], [10.5, 17.5], [16, 13.5], [24, 12]], h: 1.4, thick: 0.45, len: 20 },
  { points: [[13, 9], [17.5, 5], [24, 3.5], [30, 3.2]], h: 3.0, thick: 0.45, len: 18 },
].map((p) => {
  const base = Math.min(...p.points.map(([x, z]) => heightAt(x, z))) - 0.3;
  return { ...p, base };
});

function archMaterial(shared) {
  return new THREE.ShaderMaterial({
    uniforms: shared,
    side: THREE.DoubleSide,
    vertexShader: VS_WORLD,
    fragmentShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN; varying vec2 vUv;
      ${GLSL_WORLD}
      void main() {
        vec3 n = normalize(vN);
        vec3 v = normalize(cameraPosition - vW);
        if (dot(n, v) < 0.0) n = -n;
        float fr = pow(1.0 - max(dot(n, v), 0.0), 3.0);
        vec3 col = shade(vec3(0.90, 0.93, 0.92), n, vW);
        vec3 r = reflect(-v, n);
        vec3 env = r.y > 0.0 ? skyColor(r) : mix(vec3(0.36, 0.52, 0.28), vec3(0.62, 0.72, 0.52), smoothstep(-0.6, 0.0, r.y));
        col = mix(col, env, 0.18 + 0.5 * fr);
        col += pow(max(dot(r, uKeyDir), 0.0), 40.0) * 0.35;
        gl_FragColor = vec4(applyFog(col, vW), 1.0);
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
      uniform vec3 uColor; uniform float uI;
      ${GLSL_WORLD}
      void main() {
        vec3 v = normalize(cameraPosition - vW);
        float facing = abs(dot(normalize(vN), v));
        float pulse = 0.9 + 0.1 * sin(uTime * 1.3 + vUv.x * 12.0);
        float dist = length(vW - cameraPosition);
        float fade = exp(-dist * uFogDensity * 0.8);
        ${halo
          ? 'float a = pow(facing, 2.0) * 0.32 * pulse * fade; gl_FragColor = vec4(uColor * a, a);'
          : 'vec3 c = uColor * uI * pulse; gl_FragColor = vec4(mix(MIST, c, fade), 1.0);'}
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
      uniform float uMode;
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
          // 屋根のガラス：桟と、ゆっくり動く映り込み
          vec2 g = abs(fract(vW.xz / vec2(6.0, 4.5)) - 0.5);
          float bar = smoothstep(0.484, 0.494, max(g.x, g.y));
          float streak = smoothstep(0.7, 1.0, sin((vW.x + vW.z * 0.6) * 0.18 + uTime * 0.05) * 0.5 + 0.5);
          col = mix(col, vec3(0.95, 0.98, 0.97), bar * 0.5);
          a = a + bar * 0.22 + streak * 0.1;
          col += streak * 0.12;
        } else {
          // 縦の細いリブガラス
          float rib = pow(abs(sin(vUv.x * 3.14159 * 2.2)), 6.0);
          float line = smoothstep(0.92, 1.0, abs(sin(vUv.x * 3.14159 * 1.1)));
          col += rib * 0.12 + line * 0.35;
          a += rib * 0.12 + line * 0.35;
          a *= smoothstep(0.0, 0.4, vUv.y);
        }
        col = applyFog(col, vW);
        gl_FragColor = vec4(col, clamp(a, 0.0, 0.85));
      }`,
  });
}

function makeArchitecture(shared) {
  const out = [];
  const white = archMaterial(shared);
  const glow = glowMaterial(shared);
  const halo = glowMaterial(shared, { halo: true });
  const V = (x, y, z) => new THREE.Vector3(x, y, z);

  // ---- 頭上にかかる大きな曲線の屋根（手前左から右へ下がる）
  const roofPts = [V(-24, 15.2, 10), V(-8, 14.2, 2.5), V(8, 12.6, -0.5), V(19, 11.0, -0.5), V(24, 10.2, 5), V(23, 10.6, 18), V(10, 12.4, 26), V(-12, 14.6, 26), V(-27, 15.6, 19)];
  const frame = sweep(roofPts, { closed: true, s0: -1.0, s1: 1.0, u0: -0.45, u1: 0.45, seg: 240 });
  out.push(new THREE.Mesh(frame.geo, white));
  const strip = sweep(roofPts, { closed: true, s0: 1.0, s1: 1.12, u0: -0.47, u1: -0.33, seg: 240 });
  out.push(new THREE.Mesh(strip.geo, glow));
  const stripHalo = sweep(roofPts, { closed: true, s0: 0.75, s1: 1.6, u0: -0.8, u1: 0.0, seg: 240 });
  out.push(new THREE.Mesh(stripHalo.geo, halo));
  // 屋根のガラス（枠の内側を扇形に張る）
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

  // ---- 右端：屋根から地面へ下りるリブガラスの壁
  const colPts = [V(21.5, 0, -1.5), V(24.5, 0, -3.5), V(28.5, 0, -4.2), V(33, 0, -3.6)];
  const col = new THREE.Mesh(curtain(colPts, (p) => heightAt(p.x, p.z) - 0.5, (p) => 10.6 - (p.x - 21.5) * 0.02, 90), glassMaterial(shared, 1));
  col.renderOrder = 3;
  out.push(col);
  out.push(new THREE.Mesh(sweep(colPts.map((p) => V(p.x, heightAt(p.x, p.z) - 0.3, p.z)), { s0: -0.35, s1: 0.35, u0: 0, u1: 0.6 }).geo, white));

  // ---- 段々の白い植え込みと、縁の光るライン
  PLANTERS.forEach((p, i) => {
    const pts = p.points.map(([x, z]) => V(x, p.base, z));
    out.push(new THREE.Mesh(sweep(pts, { s0: -p.thick / 2, s1: p.thick / 2, u0: 0, u1: p.h, seg: 100 }).geo, white));
    // 天板（植え込み側に広がる白い縁）
    out.push(new THREE.Mesh(sweep(pts, { s0: -p.thick / 2 - 0.9, s1: p.thick / 2, u0: p.h - 0.12, u1: p.h, seg: 100 }).geo, white));
    out.push(new THREE.Mesh(sweep(pts, { s0: p.thick / 2, s1: p.thick / 2 + 0.06, u0: p.h - 0.16, u1: p.h - 0.08, seg: 100 }).geo, glow));
    out.push(new THREE.Mesh(sweep(pts, { s0: p.thick / 2 - 0.2, s1: p.thick / 2 + 0.6, u0: p.h - 0.5, u1: p.h + 0.15, seg: 100 }).geo, halo));
    if (i === 3) {
      // 上段にはリブガラスの手すり
      const rail = new THREE.Mesh(curtain(pts.map((v) => V(v.x, 0, v.z)), p.base + p.h, p.base + p.h + 1.3, 80), glassMaterial(shared, 1));
      rail.renderOrder = 3;
      out.push(rail);
    }
  });

  // ---- 草原を抜ける白い歩道と、両端の光るライン
  {
    const seg = 160;
    const pos = [], nor = [], uv = [], idx = [];
    const edges = [[], []];
    for (let i = 0; i <= seg; i++) {
      const t = i / seg;
      const p = pathCurve.getPointAt(t);
      const tn = pathCurve.getTangentAt(t);
      const side = new THREE.Vector3().crossVectors(tn, UP).normalize();
      const w = 0.8 - t * 0.15;
      for (const [k, sgn] of [[0, -1], [1, 1]]) {
        const x = p.x + side.x * w * sgn, z = p.z + side.z * w * sgn;
        const y = heightAt(x, z) + 0.06;
        pos.push(x, y, z);
        nor.push(0, 1, 0);
        uv.push(t, k);
        edges[k].push(V(x, y, z));
      }
      if (i < seg) {
        const a = i * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    out.push(new THREE.Mesh(g, white));
    edges.forEach((e) => {
      const pts = e.filter((_, i) => i % 8 === 0);
      out.push(new THREE.Mesh(sweep(pts, { s0: -0.05, s1: 0.05, u0: 0, u1: 0.06, seg: 160 }).geo, glow));
      out.push(new THREE.Mesh(sweep(pts, { s0: -0.35, s1: 0.35, u0: -0.05, u1: 0.25, seg: 160 }).geo, halo));
    });
  }
  out.forEach((m) => { m.frustumCulled = false; });
  return out;
}

/* ------------------------------------------------------------------ 光る球・漂う光の粒 */

function makeOrbs(shared, R) {
  const rnd = (a, b) => a + (b - a) * R();
  const list = [];
  // 植え込みの縁
  PLANTERS.forEach((p) => {
    const curve = new THREE.CatmullRomCurve3(p.points.map(([x, z]) => new THREE.Vector3(x, 0, z)));
    const n = Math.round(p.len / 3.2);
    for (let i = 0; i <= n; i++) {
      const pt = curve.getPointAt((i + 0.5) / (n + 1));
      list.push([pt.x, p.base + p.h + 0.2, pt.z, rnd(0.1, 0.14)]);
    }
  });
  // 歩道沿い
  for (let i = 0; i < 12; i++) {
    const t = 0.22 + (i / 12) * 0.78;
    const p = pathCurve.getPointAt(t);
    const tn = pathCurve.getTangentAt(t);
    const side = new THREE.Vector3().crossVectors(tn, UP).normalize().multiplyScalar(i % 2 ? 2.2 : -2.2);
    list.push([p.x + side.x, heightAt(p.x + side.x, p.z + side.z) + 0.2, p.z + side.z, 0.13]);
  }
  // 右手の丘と草原
  while (list.length < Q.orbs) {
    const r = R();
    let x, z;
    if (r < 0.55) { x = rnd(12, 48); z = rnd(-5, -70); }
    else { x = rnd(-40, 30); z = rnd(-5, -90); }
    list.push([x, heightAt(x, z) + rnd(0.2, 0.6), z, rnd(0.14, 0.26)]);
  }

  const N = list.length;
  const geo = new THREE.SphereGeometry(1, 14, 10);
  const mat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vW; varying vec3 vN;
      void main() {
        mat4 im = mat4(1.0);
        #ifdef USE_INSTANCING
          im = instanceMatrix;
        #endif
        vec4 w = modelMatrix * im * vec4(position, 1.0);
        vec3 ip = (modelMatrix * im * vec4(0, 0, 0, 1)).xyz;
        w.y += sin(uTime * 1.1 + ip.x * 1.7 + ip.z) * 0.05;
        vW = w.xyz; vN = normalize(mat3(modelMatrix * im) * normal);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN;
      ${GLSL_WORLD}
      void main() {
        vec3 v = normalize(cameraPosition - vW);
        float f = max(dot(normalize(vN), v), 0.0);
        vec3 c = mix(vec3(0.95, 1.0, 0.95), vec3(1.15, 1.12, 1.05), f);
        float dist = length(vW - cameraPosition);
        gl_FragColor = vec4(mix(MIST, c, exp(-dist * uFogDensity * 0.7)), 1.0);
      }`,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, N);
  const pos = new Float32Array(N * 3), size = new Float32Array(N);
  list.forEach(([x, y, z, r], i) => {
    _m.compose(_v.set(x, y, z), _q.identity(), _s.setScalar(r));
    mesh.setMatrixAt(i, _m);
    pos.set([x, y, z], i * 3);
    size[i] = r;
  });
  mesh.frustumCulled = false;

  // 球のまわりのにじみ
  const hg = new THREE.BufferGeometry();
  hg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  hg.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  const haloMat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uPx: { value: 1 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float aSize;
      uniform float uTime;
      varying float vA;
      void main() {
        vec3 p = position;
        p.y += sin(uTime * 1.1 + p.x * 1.7 + p.z) * 0.05;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float h = projectionMatrix[1][1];
        gl_PointSize = clamp(aSize * 6.0 * h * 400.0 / -mv.z, 2.0, 70.0);
        vA = (0.75 + 0.25 * sin(uTime * 2.0 + p.x)) * exp(length(mv.xyz) * -0.004);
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

function makeDust(shared, R) {
  const N = Q.dust;
  const pos = new Float32Array(N * 3), seed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    pos.set([-35 + R() * 70, R() * 12, -40 + R() * 66], i * 3);
    seed[i] = R();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: shared,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime;
      uniform vec3 uSunDir;
      varying float vA;
      void main() {
        vec3 p = position;
        float t = uTime * (0.15 + aSeed * 0.2);
        p += vec3(sin(t + aSeed * 30.0) * 1.5, mod(uTime * 0.25 * (0.3 + aSeed) + aSeed * 12.0, 12.0) - position.y * 0.0, cos(t * 0.8 + aSeed * 20.0) * 1.5);
        p.y = mod(p.y, 12.0);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((0.06 + aSeed * 0.08) * projectionMatrix[1][1] * 500.0 / -mv.z, 1.0, 9.0);
        vec3 dir = normalize((modelMatrix * vec4(p, 1.0)).xyz - cameraPosition);
        float toSun = pow(max(dot(dir, uSunDir), 0.0), 3.0);
        vA = (0.25 + toSun * 0.8) * sin(fract(uTime * 0.05 + aSeed) * 3.14159) * smoothstep(0.0, 1.5, p.y) * smoothstep(12.0, 9.0, p.y);
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = smoothstep(1.0, 0.0, d) * vA;
        gl_FragColor = vec4(vec3(1.0, 0.95, 0.8) * a, a);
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
        float a = smoothstep(0.3, 0.75, n) * edge * smoothstep(30.0, 80.0, dist) * 0.7;
        vec3 c = mix(MIST, skyColor(normalize(vW - cameraPosition)), 0.3);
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
      uniform vec2 uSun; uniform float uAspect, uIntro, uTime;
      ${GLSL_NOISE}
      void main() {
        vec2 d = vUv - uSun; d.x *= uAspect;
        float r = length(d);
        float ang = atan(d.y, d.x);
        float rays = 0.55 + 0.45 * noise(vec2(ang * 9.0, uTime * 0.07));
        rays *= 0.6 + 0.4 * noise(vec2(ang * 23.0, -uTime * 0.05));
        float glow = exp(-r * 4.5) * 0.22 + rays * exp(-r * 2.4) * 0.11;
        vec3 add = vec3(1.0, 0.88, 0.68) * glow;
        float vig = smoothstep(0.5, 1.3, length((vUv - 0.5) * vec2(uAspect, 1.0))) * 0.28;
        float e = uIntro * uIntro * (3.0 - 2.0 * uIntro);
        vec3 cream = vec3(0.93, 0.94, 0.91);
        float a = 1.0 - (1.0 - vig) * e;
        vec3 rgb = add * e + cream * (1.0 - e);
        gl_FragColor = vec4(rgb, a);
      }`,
  });
  const scene = new THREE.Scene();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  scene.add(quad);
  return { scene, camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), uniforms };
}

/* ------------------------------------------------------------------ 「FOR THE NEXT」 */

async function makeTitle(el, shared) {
  try { await document.fonts.load(`300 40px Inter`); } catch (e) { /* フォントが無くても続行 */ }
  const PAD = 40;
  const uniforms = {
    uText: { value: null },
    uTime: { value: 0 },
    uReveal: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uMotion: { value: REDUCED ? 0 : 1 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    premultipliedAlpha: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uText;
      uniform float uTime, uReveal, uMotion;
      uniform vec2 uRes;
      varying vec2 vUv;
      ${GLSL_NOISE}
      void main() {
        vec2 px = vUv * uRes;
        vec4 t = texture2D(uText, vUv);
        float a = t.r, glow = t.g;
        // 登場：霧の中から左から右へ浮かび上がる
        float front = vUv.x * 0.8 + fbm(px * 0.02) * 0.25;
        float vis = smoothstep(front - 0.08, front + 0.02, uReveal);
        float edge = smoothstep(front - 0.2, front - 0.04, uReveal) * (1.0 - vis);
        // 約8秒ごとに光が文字をなでる
        float cyc = fract(uTime / 8.0);
        float sx = mix(-0.4, 1.4, smoothstep(0.0, 0.45, cyc));
        float sweep = exp(-pow((vUv.x - sx + (vUv.y - 0.5) * 0.4) * 6.0, 2.0)) * uMotion;
        vec3 col = mix(vec3(1.0), vec3(1.0, 0.95, 0.82), sweep * 0.6) + sweep * 0.35;
        float textA = a * vis;
        float shadow = smoothstep(0.0, 0.7, glow) * 0.42 * vis;
        float halo = glow * (0.10 + sweep * 0.45) * vis;
        vec3 haloCol = vec3(1.0, 0.96, 0.85);
        vec3 edgeCol = vec3(0.9, 1.0, 0.92) * edge * (glow * 1.2 + a * 0.6);
        vec3 rgb = col * textA + haloCol * halo + edgeCol + vec3(0.02, 0.05, 0.03) * shadow * (1.0 - textA);
        float alpha = clamp(textA + shadow * (1.0 - textA) + halo * 0.5 + edge * glow * 0.6, 0.0, 1.0);
        gl_FragColor = vec4(rgb, alpha);
      }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0), mat);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const camera = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
  let texture = null, key = '';

  function layout(W, H) {
    camera.right = W;
    camera.top = H;
    camera.updateProjectionMatrix();
    const hr = header.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const size = parseFloat(cs.fontSize) || 48;
    const track = parseFloat(cs.letterSpacing) || 0;
    const w = Math.ceil(r.width + PAD * 2), h = Math.ceil(r.height + PAD * 2);
    quad.position.set(r.left - hr.left - PAD, H - (r.bottom - hr.top) - PAD, 0);
    quad.scale.set(w, h, 1);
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
      // 文字間隔は1文字ずつ置いて再現（ブラウザ差をなくす）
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
  return { scene, camera, uniforms, layout };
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
