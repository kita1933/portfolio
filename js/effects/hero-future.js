/**
 * トップ（header）― 近未来の背景と「光の粒子を集めて現れる」演出
 *
 *  1. 最初は真っ暗。かすかな光の粒だけが漂い、「タップして、くるくる回してください」と案内
 *  2. タップ（クリック）したまま円を描くと、光の粒子が渦を巻いて集まってくる
 *  3. 十分に回すと、粒子が「FOR THE NEXT」・ロゴ・Partnership の形に集まり、
 *     光がはじけて近未来の背景（光のグリッドの床・浮かぶ光の結晶・オーロラ・光の輪・流れる光）が現れる
 *  - 「スキップ」で自動的に現れる。同じタブで2回目以降は自動で現れる（sessionStorage）
 *  - キーボードでナビにフォーカスした場合も自動で現れる
 *  - 「視差効果を減らす」設定では、最初から現れた状態の静止画
 *  - ナビで Portfolio / Contact を選んだ時の画面切り替えは js/effects/screens.js（ロゴや文字の形を sampleTargets で渡す）
 *  - WebGL が使えない・失敗した場合は、暗いグラデーションの背景で最初から全部表示（css/hero.css）
 */
import * as THREE from 'three';

const root = document.documentElement;
const header = document.querySelector('body > header');

const MOBILE = window.matchMedia('(max-width: 768px)').matches
  || (window.matchMedia('(pointer: coarse)').matches && Math.min(window.innerWidth, window.innerHeight) < 820);
const TOUCH = window.matchMedia('(pointer: coarse)').matches;
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const Q = MOBILE
  ? { particles: 3800, crystals: 16, streaks: 70, maxDpr: 1.5, minDpr: 0.75, step: 2 }
  : { particles: 8500, crystals: 30, streaks: 150, maxDpr: 1.75, minDpr: 1, step: 2 };
const STORE = 'kikumi-hero-revealed';
const ROTATIONS = 2.5; // 何周まわすと現れるか
const TAU = Math.PI * 2;

function restore() {
  root.classList.remove('hero-pending', 'hero-ready', 'hero-locked');
  root.classList.add('hero-revealed');
  if (header) header.querySelectorAll(':scope > .hero-canvas, :scope > .hero-ui').forEach((c) => c.remove());
}

/* ------------------------------------------------------------------ GLSL 共通 */

const GLSL = /* glsl */ `
uniform float uTime, uReveal, uEnergy, uSwirl;
const vec3 CYAN = vec3(0.25, 0.90, 1.0);
const vec3 MINT = vec3(0.35, 1.0, 0.72);
const vec3 HOR = vec3(0.02, 0.17, 0.21);
float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
vec3 haze(vec3 col, float dist) { return mix(col, HOR * 0.55 * uReveal, 1.0 - exp(-dist * 0.0065)); }
`;

const VS = /* glsl */ `
varying vec3 vW; varying vec3 vN; varying vec2 vUv;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

/* ------------------------------------------------------------------ 本体 */

async function start() {
  const canvas = document.createElement('canvas');
  canvas.className = 'hero-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: !MOBILE, powerPreference: 'high-performance' });
  } catch (e) {
    restore();
    return;
  }
  renderer.setClearColor(0x000000, 1);
  renderer.autoClear = false;

  const shared = {
    uTime: { value: 0 },
    uReveal: { value: 0 },
    uEnergy: { value: 0 },
    uSwirl: { value: 0 },
    // 指・カーソルの位置（画面の 0〜1、y は上向き）と、その反応の強さ。奥のオーロラが反応する
    uCursor: { value: new THREE.Vector2(0.5, 0.5) },
    uCursorAmt: { value: 0 },
    uAspect: { value: 16 / 9 },
  };
  const R = rng(2045);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.3, 1500);
  const sky = makeSky(shared);
  scene.add(sky, makeCrystals(shared, R), makeAurora(shared), makePortal(shared), makeStreaks(shared, R));
  const post = makePost(shared);
  const dust = makeParticles(shared, R);
  const trail = REDUCED ? null : makeDustTrail();
  if (trail) dust.scene.add(trail.mesh);

  // ---- サイズと粒子の行き先（文字・ロゴの形）
  let W = 0, H = 0, dpr = Math.min(window.devicePixelRatio || 1, Q.maxDpr), baseFov = 55;
  const resize = async () => {
    W = header.clientWidth;
    H = header.clientHeight;
    if (!W || !H) return;
    renderer.setPixelRatio(dpr);
    renderer.setSize(W, H, false);
    const aspect = W / H;
    camera.aspect = aspect;
    const minH = THREE.MathUtils.degToRad(70);
    baseFov = Math.min(88, Math.max(55, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(minH / 2) / aspect))));
    camera.fov = baseFov;
    camera.updateProjectionMatrix();
    post.uniforms.uAspect.value = aspect;
    dust.resize(W, H, dpr);
    await dust.setTargets(sampleTargets(W, H));
  };

  header.prepend(canvas);
  await resize();

  // ---- 状態
  const st = {
    energy: 0, shown: 0, swirl: 0, revealAt: -1, auto: false, autoAt: 0,
    touching: false, pointer: new THREE.Vector2(-9999, -9999), touch: 0,
    cur: { x: 0.5, y: 0.5, amt: 0 },
  };
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  let seen = false;
  try { seen = sessionStorage.getItem(STORE) === '1'; } catch (e) { /* 無視 */ }

  const ui = REDUCED ? null : makeUI();
  const startAuto = (delay = 0) => {
    if (st.auto || st.revealAt >= 0) return;
    st.auto = true;
    st.autoAt = delay;
  };
  if (ui) {
    ui.skip.addEventListener('click', () => startAuto(0));
    bindGesture(st, mouse, () => st.revealAt >= 0);
    // キーボードでナビへ移動したら、待たせずに表示
    header.addEventListener('focusin', (e) => { if (!e.target.closest('.hero-ui')) startAuto(0); });
  }

  const reveal = (t) => {
    if (st.revealAt >= 0) return;
    st.revealAt = t;
    root.classList.add('hero-revealed');
    root.classList.remove('hero-locked');
    try { sessionStorage.setItem(STORE, '1'); } catch (e) { /* 無視 */ }
  };

  // ---- 描画
  const pos = new THREE.Vector3();
  const look = new THREE.Vector3();
  const render = (t, dt) => {
    // 回した量 → 粒子の集まり具合
    if (st.auto && t >= st.autoAt) {
      st.energy = Math.min(1, st.energy + dt * 0.45);
      st.swirl += dt * 2.2;
    }
    if (!st.touching && !st.auto && st.energy < 1) st.energy = Math.max(0, st.energy - dt * 0.03);
    st.shown += (st.energy - st.shown) * Math.min(1, dt * 1.6); // 粒子はゆっくり追いかける
    if (st.energy >= 1 && st.shown > 0.985) reveal(t);
    st.touch += ((st.touching ? 1 : 0) - st.touch) * Math.min(1, dt * 5);
    const rv = st.revealAt < 0 ? 0 : Math.min(1, (t - st.revealAt) / 5.0);
    const rvE = 1 - Math.pow(1 - rv, 3);

    shared.uTime.value = t;
    shared.uEnergy.value = st.shown;
    shared.uSwirl.value = st.swirl + t * 0.15;
    shared.uReveal.value = rvE;
    post.uniforms.uFlash.value = st.revealAt < 0 ? st.shown * st.shown * 0.12 : Math.exp(-(t - st.revealAt) * 1.4) * 0.8;
    dust.uniforms.uPointer.value.copy(st.pointer);
    dust.uniforms.uTouch.value = st.touch;
    if (ui) ui.update(st.shown, st.revealAt >= 0);
    if (trail) trail.update(t, dpr);
    // 奥のオーロラ：指・カーソルの位置へなめらかに追いかけ、動きが止まると落ち着く
    const cu = shared.uCursor.value;
    cu.x += (st.cur.x - cu.x) * Math.min(1, dt * 5);
    cu.y += (st.cur.y - cu.y) * Math.min(1, dt * 5);
    st.cur.amt = Math.max(0, st.cur.amt - dt * 0.45);
    shared.uCursorAmt.value += (st.cur.amt - shared.uCursorAmt.value) * Math.min(1, dt * 3);
    shared.uAspect.value = W / Math.max(1, H);

    // カメラ：現れると少し前へ。マウスでわずかに視点が動く
    mouse.x += (mouse.tx - mouse.x) * Math.min(1, dt * 2);
    mouse.y += (mouse.ty - mouse.y) * Math.min(1, dt * 2);
    const rect = header.getBoundingClientRect();
    const sp = Math.min(1, Math.max(0, -rect.top / Math.max(1, rect.height)));
    pos.set(Math.sin(t * 0.05) * 1.2 + mouse.x * 1.6, 2.6 + mouse.y * -0.6 + sp * 2, 16 - rvE * 4 - sp * 6);
    look.set(mouse.x * 6, 6.5 - mouse.y * 2 + sp * 4, -120);
    camera.position.copy(pos);
    camera.lookAt(look);
    camera.updateMatrixWorld();
    sky.position.copy(pos);

    renderer.clear();
    renderer.render(scene, camera);
    renderer.render(post.scene, post.camera);
    renderer.render(dust.scene, dust.camera);
  };

  if (REDUCED) {
    st.energy = st.shown = 1;
    st.revealAt = 0; // 現れきった状態（t=100 で描くので光のフラッシュも残らない）
    root.classList.add('hero-revealed');
    render(100, 0.016);
    root.classList.add('hero-ready');
    let rt;
    new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(async () => { await resize(); render(100, 0.016); }, 150); }).observe(header);
    return;
  }

  root.classList.add('hero-locked');
  render(0, 0.016);
  root.classList.add('hero-ready');
  if (seen) startAuto(0.4);

  let visible = true, running = false, t0 = -1, last = 0, acc = 0, frames = 0;
  const frame = (now) => {
    if (!running) return;
    requestAnimationFrame(frame);
    if (t0 < 0) { t0 = now; last = now; }
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const t = (now - t0) / 1000;
    render(t, dt);
    if (t > 1.5) {
      acc += dt;
      frames++;
      if (frames >= 90) {
        if (acc / frames > 0.024 && dpr > Q.minDpr) { dpr = Math.max(Q.minDpr, dpr - 0.25); resize(); }
        acc = 0;
        frames = 0;
      }
    }
  };
  const update = () => {
    const should = visible && !document.hidden;
    if (should && !running) {
      running = true;
      requestAnimationFrame((n) => { if (t0 >= 0) t0 += n - last; last = n; frame(n); });
    }
    if (!should) running = false;
  };
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; update(); }).observe(header);
  document.addEventListener('visibilitychange', update);
  // 指・カーソル（現れた後）：奥のオーロラが反応し、通った所に光の粒が残る
  if (trail) {
    const feed = (e, fresh) => {
      if (st.revealAt < 0) return;
      const r = header.getBoundingClientRect();
      const x = e.clientX - r.left, y = r.height - (e.clientY - r.top);
      st.cur.x = x / r.width;
      st.cur.y = y / r.height;
      st.cur.amt = Math.min(1, st.cur.amt + (fresh ? 0.6 : 0.12));
      trail.add(x, y, shared.uTime.value, fresh);
    };
    header.addEventListener('pointerdown', (e) => feed(e, true), { passive: true });
    header.addEventListener('pointermove', (e) => feed(e, false), { passive: true });
    header.addEventListener('pointerleave', () => trail.cut());
  }
  header.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const r = header.getBoundingClientRect();
    mouse.tx = (e.clientX - r.left) / r.width * 2 - 1;
    mouse.ty = (e.clientY - r.top) / r.height * 2 - 1;
  }, { passive: true });
  let rt;
  new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(() => { resize(); }, 150); }).observe(header);
  header.__hero = { st, trail, reveal: () => startAuto(0) }; // 確認用
  update();
}

/* ------------------------------------------------------------------ 回す操作 */

function bindGesture(st, mouse, isRevealed) {
  const ignore = (e) => e.target.closest('a, button, input, textarea, select, label');
  let pid = null, cx = 0, cy = 0, prevA = null, lx = 0, ly = 0;
  const toLocal = (e) => {
    const r = header.getBoundingClientRect();
    return [e.clientX - r.left, r.height - (e.clientY - r.top)];
  };
  header.addEventListener('pointerdown', (e) => {
    if (pid !== null || ignore(e) || (e.pointerType === 'mouse' && e.button !== 0)) return;
    pid = e.pointerId;
    st.touching = true;
    if (!isRevealed()) e.preventDefault();
    try { header.setPointerCapture(pid); } catch (err) { /* 無視 */ }
    [lx, ly] = toLocal(e);
    cx = lx;
    cy = ly;
    prevA = null;
    st.pointer.set(lx, ly);
  });
  header.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pid) return;
    const [x, y] = toLocal(e);
    st.pointer.set(x, y);
    // 円の中心は最近の位置の平均（どこで回しても反応する）
    cx += (x - cx) * 0.06;
    cy += (y - cy) * 0.06;
    const dx = x - cx, dy = y - cy;
    const r = Math.hypot(dx, dy);
    const a = Math.atan2(dy, dx);
    if (prevA !== null && r > 14) {
      let d = a - prevA;
      if (d > Math.PI) d -= TAU;
      if (d < -Math.PI) d += TAU;
      st.swirl += d * 0.9;
      if (!isRevealed()) st.energy = Math.min(1, st.energy + Math.abs(d) / (TAU * ROTATIONS));
    }
    // まっすぐ動かしただけでも、ほんの少し進む
    if (!isRevealed()) st.energy = Math.min(1, st.energy + Math.hypot(x - lx, y - ly) * 0.00003);
    prevA = r > 14 ? a : prevA;
    lx = x;
    ly = y;
  });
  const end = (e) => {
    if (e && e.pointerId !== pid) return;
    pid = null;
    st.touching = false;
  };
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((n) => header.addEventListener(n, end));
  window.addEventListener('blur', () => end());
  // 現れるまではヘッダー上でページをスクロールさせない（タッチで回すため）
  header.addEventListener('touchmove', (e) => { if (!isRevealed() && st.touching && e.cancelable) e.preventDefault(); }, { passive: false });
  header.addEventListener('contextmenu', (e) => { if (!isRevealed()) e.preventDefault(); });
}

function makeUI() {
  const el = document.createElement('div');
  el.className = 'hero-ui';
  const C = 2 * Math.PI * 30;
  el.innerHTML = `
    <div class="hero-guide" role="note">
      <div class="hero-guide__ring" aria-hidden="true">
        <svg viewBox="0 0 72 72">
          <circle class="hero-guide__track" cx="36" cy="36" r="30"/>
          <circle class="hero-guide__bar" cx="36" cy="36" r="30" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${C.toFixed(1)}"/>
        </svg>
        <svg class="hero-guide__icon" viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.34-5.66" /><path d="M20 4v4.5h-4.5" /></svg>
      </div>
      <p class="hero-guide__text">${TOUCH ? '画面をタップして、<br>くるくる回してください' : 'クリックしたまま、<br>くるくる回してください'}</p>
      <p class="hero-guide__sub">${TOUCH ? 'TAP &amp; ROTATE' : 'CLICK &amp; ROTATE'}</p>
    </div>
    <button type="button" class="hero-skip">スキップ<span aria-hidden="true"> ›</span></button>`;
  header.appendChild(el);
  const bar = el.querySelector('.hero-guide__bar');
  let last = -1, lastR = null;
  return {
    skip: el.querySelector('.hero-skip'),
    update(e, revealed) {
      if (Math.abs(e - last) > 0.002) {
        last = e;
        bar.setAttribute('stroke-dashoffset', (C * (1 - e)).toFixed(1));
        el.style.setProperty('--e', e.toFixed(3));
      }
      if (revealed !== lastR) {
        lastR = revealed;
        el.classList.toggle('is-done', revealed);
      }
    },
  };
}

/* ------------------------------------------------------------------ 粒子の行き先：文字とロゴの形を点にする */

export function sampleTargets(W, H) {
  const hr = header.getBoundingClientRect();
  const out = [];
  const step = Q.step;
  const layer = (kind, draw) => {
    const c = document.createElement('canvas');
    c.width = Math.ceil(W);
    c.height = Math.ceil(H);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    if (!draw(ctx)) return;
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    for (let y = 0; y < c.height; y += step) {
      for (let x = 0; x < c.width; x += step) {
        if (d[(y * c.width + x) * 4 + 3] > 110) out.push([x, H - y, kind]);
      }
    }
  };
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left - hr.left, y: r.top - hr.top, w: r.width, h: r.height };
  };
  // 「FOR THE NEXT」
  const catchEl = header.querySelector('.hero-catch');
  if (catchEl) layer(2, (ctx) => {
    const r = rectOf(catchEl);
    const cs = getComputedStyle(catchEl);
    const size = parseFloat(cs.fontSize) || 48;
    const track = parseFloat(cs.letterSpacing) || 0;
    ctx.font = `${cs.fontWeight} ${size}px ${cs.fontFamily}`;
    ctx.textBaseline = 'middle';
    const chars = [...catchEl.textContent.trim()];
    const ws = chars.map((ch) => ctx.measureText(ch).width);
    const total = ws.reduce((a, b) => a + b, 0) + track * (chars.length - 1);
    let x = r.x + r.w / 2 - total / 2 + parseFloat(cs.paddingLeft || 0) / 2;
    chars.forEach((ch, i) => { ctx.fillText(ch, x, r.y + r.h / 2); x += ws[i] + track; });
    return true;
  });
  // ロゴ画像
  const logo = header.querySelector('.logo-image');
  if (logo && logo.complete && logo.naturalWidth) layer(0, (ctx) => {
    const r = rectOf(logo);
    ctx.drawImage(logo, r.x, r.y, r.w, r.h);
    return true;
  });
  // Partnership by りりり Creative Office（2段）
  const ps = header.querySelector('.partnership');
  if (ps) layer(1, (ctx) => {
    const r = rectOf(ps);
    const text = (ps.dataset.text || ps.textContent).trim().replace(/\s+/g, ' ');
    const m = text.match(/^(Partnership by)\s*(.*)$/i);
    const l1 = (m ? m[1] : '').toUpperCase();
    const l2 = (m ? m[2] : text).replace(/(りりり)(?=\S)/, '$1 ');
    const base = parseFloat(getComputedStyle(ps).fontSize) || 20;
    const f1 = Math.max(10, base * 0.56);
    ctx.font = `300 100px Inter, "Hiragino Sans", "Noto Sans JP", sans-serif`;
    const w100 = ctx.measureText(l2).width + 0.08 * 100 * ([...l2].length - 1);
    const f2 = Math.min(base * 1.45, (r.w * 0.98) / w100 * 100);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `400 ${f1}px Inter, "Hiragino Sans", sans-serif`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${0.42 * f1}px`;
    const y1 = r.y + f1;
    ctx.fillText(l1, r.x + r.w / 2, y1);
    ctx.font = `300 ${f2}px Inter, "Hiragino Sans", "Noto Sans JP", sans-serif`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${0.08 * f2}px`;
    ctx.fillText(l2, r.x + r.w / 2, y1 + f1 * 0.2 + f1 * 0.9 + f2);
    return true;
  });
  return out;
}

/* ------------------------------------------------------------------ 光の粒子（画面座標） */

function makeParticles(shared, R) {
  const N = Q.particles;
  const seed = new Float32Array(N * 4), target = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    seed.set([R(), R(), R(), R()], i * 4);
    target.set([0, 0, -1], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const tAttr = new THREE.BufferAttribute(target, 3);
  g.setAttribute('aTarget', tAttr);
  const uniforms = {
    ...shared,
    uRes: { value: new THREE.Vector2(1, 1) },
    uCenter: { value: new THREE.Vector2(0, 0) },
    uPointer: { value: new THREE.Vector2(-9999, -9999) },
    uTouch: { value: 0 },
    uDpr: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      attribute vec3 aTarget;
      uniform vec2 uRes, uCenter, uPointer;
      uniform float uTouch, uDpr;
      varying float vA;
      varying vec3 vC;
      ${GLSL}
      void main() {
        float e = uEnergy;
        // 1) 暗闇に漂う
        vec2 sc = aSeed.xy * uRes + vec2(sin(uTime * 0.21 + aSeed.z * 20.0), cos(uTime * 0.17 + aSeed.w * 20.0)) * 24.0;
        // 2) 回すと渦を巻いて集まる
        float w1 = smoothstep(0.0, 0.5, e * 1.15 - aSeed.x * 0.15);
        float ang = aSeed.z * 6.2832 + uSwirl * (0.55 + aSeed.w * 0.9);
        float rr = mix(length(uRes) * 0.55, min(uRes.x, uRes.y) * (0.1 + 0.34 * aSeed.w), w1);
        vec2 vort = uCenter + vec2(cos(ang), sin(ang) * 0.7) * rr;
        vec2 p = mix(sc, vort, w1);
        // 3) 文字・ロゴの形へ
        float has = step(-0.5, aTarget.z);
        float w2 = has * smoothstep(0.52 + aSeed.y * 0.25, 0.8 + aSeed.y * 0.2, e);
        float w2s = w2 * w2 * (3.0 - 2.0 * w2);
        vec2 spiral = vec2(cos(ang * 2.0), sin(ang * 2.0)) * 40.0 * (1.0 - w2s) * w2s;
        p = mix(p, aTarget.xy, w2s) + spiral;
        // 指（カーソル）の近くの粒子は引き寄せられる
        vec2 dp = uPointer - p;
        p += dp * exp(-dot(dp, dp) / (110.0 * 110.0)) * uTouch * 0.4 * (1.0 - w2) * (1.0 - uReveal);
        // 4) 現れた後：形を作った粒子は消え（本物の文字に置き換わる）、残りは静かに漂う
        vec2 amb = vec2(aSeed.x * uRes.x + sin(uTime * 0.1 + aSeed.z * 30.0) * 30.0, mod(aSeed.y * uRes.y + uTime * (5.0 + aSeed.w * 12.0), uRes.y));
        p = mix(p, amb, (1.0 - has) * smoothstep(0.15, 1.0, uReveal));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 0.0, 1.0);

        float tw = 0.6 + 0.4 * sin(uTime * 3.0 + aSeed.z * 50.0);
        float dark = mix(step(aSeed.y, 0.3) * 0.5, 1.0, smoothstep(0.0, 0.12, e)); // 最初はごく一部だけ光る
        vA = mix(0.3, 1.0, smoothstep(0.0, 0.6, e)) * tw * dark;
        vA *= mix(1.0, 1.0 - smoothstep(0.3, 0.8, uReveal), has);
        vA = mix(vA, 0.3 * tw, (1.0 - has) * smoothstep(0.3, 1.0, uReveal));
        // 大きな画面では粒子も少し大きく・明るく（PCで暗すぎないように）
        float big = clamp(length(uRes) / 900.0, 1.0, 1.9);
        vA *= mix(1.0, 1.35, (big - 1.0) / 0.9);
        gl_PointSize = (has > 0.5 ? mix(2.4 + aSeed.w * 1.6, 1.9, w2) : 1.4 + aSeed.w * 2.2) * big * uDpr;
        vec3 logo = vec3(0.35, 1.0, 0.45), white = vec3(0.85, 0.97, 1.0);
        vec3 tc = aTarget.z < 0.5 ? logo : white;
        vC = mix(mix(CYAN, MINT, aSeed.z), tc, w2);
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      varying vec3 vC;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = (exp(-d * d * 4.0) * 0.7 + exp(-d * d * 18.0) * 0.6) * vA;
        if (a < 0.004) discard;
        gl_FragColor = vec4(vC * a, a);
      }`,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(pts);
  const camera = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
  const NT = Math.round(N * 0.72);
  return {
    scene, camera, uniforms,
    resize(W, H, dpr) {
      camera.right = W;
      camera.top = H;
      camera.updateProjectionMatrix();
      uniforms.uRes.value.set(W, H);
      uniforms.uDpr.value = dpr;
      const logo = header.querySelector('.logo-image');
      if (logo) {
        const hr = header.getBoundingClientRect(), r = logo.getBoundingClientRect();
        uniforms.uCenter.value.set(r.left - hr.left + r.width / 2, H - (r.top - hr.top + r.height / 2));
      } else uniforms.uCenter.value.set(W / 2, H / 2);
    },
    async setTargets(pts) {
      const logo = header.querySelector('.logo-image');
      if (logo && !(logo.complete && logo.naturalWidth)) {
        try { await logo.decode(); } catch (e) { /* 無視 */ }
        pts = sampleTargets(uniforms.uRes.value.x, uniforms.uRes.value.y);
      }
      for (let i = pts.length - 1; i > 0; i--) {
        const j = Math.floor(R() * (i + 1));
        [pts[i], pts[j]] = [pts[j], pts[i]];
      }
      for (let i = 0; i < N; i++) {
        if (i < NT && pts.length) {
          const p = pts[i % pts.length];
          target.set([p[0] + (R() - 0.5) * 1.2, p[1] + (R() - 0.5) * 1.2, p[2]], i * 3);
        } else target.set([0, 0, -1], i * 3);
      }
      tAttr.needsUpdate = true;
    },
  };
}

/* ------------------------------------------------------------------ 近未来の背景 */

function makeSky(shared) {
  const mat = new THREE.ShaderMaterial({
    uniforms: shared,
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      ${GLSL}
      void main() {
        vec3 d = normalize(vDir);
        float y = d.y;
        vec3 c = mix(vec3(0.0, 0.012, 0.022), vec3(0.0, 0.0, 0.006), smoothstep(0.0, 0.6, y));
        c += HOR * exp(-abs(y) * 13.0) * 1.5;
        c += MINT * 0.22 * exp(-abs(y) * 70.0);
        // 星
        vec2 sp = vec2(atan(d.z, d.x) * 90.0, y * 180.0);
        float h = hash(floor(sp));
        float star = step(0.994, h) * smoothstep(0.06, 0.3, y) * (0.5 + 0.5 * sin(uTime * 2.0 + h * 40.0));
        c += vec3(0.7, 0.9, 1.0) * star * 0.7;
        gl_FragColor = vec4(c * uReveal, 1.0);
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(1000, 40, 20), mat);
  m.renderOrder = -10;
  m.frustumCulled = false;
  return m;
}

/**
 * 宙に浮かぶ光の結晶（多面体）。ゆっくり回りながら上下に漂い、
 * 縁と輪郭が光り、表面を光の帯が流れる。現れる時は手前から順に下から浮かび上がる
 */
function makeCrystals(shared, R) {
  const geo = new THREE.OctahedronGeometry(1, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: shared,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN; varying float vId; varying float vRise; varying float vLy;
      ${GLSL}
      vec3 rotY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
      vec3 rotZ(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }
      void main() {
        mat4 im = mat4(1.0);
        #ifdef USE_INSTANCING
          im = instanceMatrix;
        #endif
        vec3 ib = im[3].xyz;
        vec3 sc = vec3(length(im[0].xyz), length(im[1].xyz), length(im[2].xyz));
        float id = hash(ib.xz * 0.37);
        float d0 = clamp(length(ib.xz - vec2(0.0, 16.0)) / 460.0, 0.0, 1.0);
        float rise = smoothstep(d0 * 0.7, d0 * 0.7 + 0.3, uReveal);
        float a = uTime * (0.08 + id * 0.22) * (id > 0.5 ? 1.0 : -1.0) + id * 6.28;
        float tilt = (id - 0.5) * 0.5;
        vec3 lp = rotZ(rotY(position * sc, a), tilt);
        vec3 ln = rotZ(rotY(normal, a), tilt);
        float bob = sin(uTime * (0.35 + id * 0.4) + id * 20.0) * (0.6 + sc.y * 0.06);
        vec3 w = ib + lp + vec3(0.0, bob - (1.0 - rise) * (12.0 + sc.y), 0.0);
        vW = w; vN = ln; vId = id; vRise = rise; vLy = position.y;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN; varying float vId; varying float vRise; varying float vLy;
      ${GLSL}
      void main() {
        if (vRise < 0.002) discard;
        vec3 n = normalize(vN);
        vec3 v = normalize(cameraPosition - vW);
        float fr = pow(1.0 - abs(dot(n, v)), 2.2);
        float diff = max(dot(n, normalize(vec3(-0.35, 0.8, 0.45))), 0.0);
        // 面の境目（稜線）を光らせる
        float edge = clamp(length(fwidth(n)) * 9.0, 0.0, 1.0);
        // 表面を上下に流れる光の帯
        float bandPos = fract(uTime * (0.12 + vId * 0.1) + vId) * 2.6 - 1.3;
        float band = exp(-pow((vLy - bandPos) / 0.07, 2.0));
        vec3 tint = mix(CYAN, MINT, vId);
        // 面はほとんど透明なガラス、稜線と輪郭だけが光る
        vec3 col = tint * (0.012 + diff * 0.05) + tint * fr * 0.6 + mix(tint, vec3(1.0), 0.55) * edge * 1.8 + vec3(0.75, 1.0, 0.95) * band * 0.3;
        float dist = length(vW - cameraPosition);
        float fade = exp(-dist * 0.0035) * vRise;
        gl_FragColor = vec4(col * fade, 1.0);
      }`,
  });
  const list = [];
  const rnd = (a, b) => a + (b - a) * R();
  for (let i = 0; i < Q.crystals; i++) {
    const side = R() < 0.5 ? -1 : 1;
    const z = -rnd(20, 360);
    const far = -z / 360;
    // 中央（文字の後ろ）は空けて、両脇の空中に奥行きをもって散らす
    const x = side * (18 + far * 50 + rnd(0, 26 + far * 120));
    const h = rnd(2.2, 5.5) * (0.8 + far * 2.4) * (i % 7 === 0 ? 1.7 : 1);
    const y = rnd(6, 16) + h + far * rnd(10, 70);
    list.push([x, y, z, h * rnd(0.32, 0.5), h, h * rnd(0.32, 0.5)]);
  }
  const mesh = new THREE.InstancedMesh(geo, mat, list.length);
  const m = new THREE.Matrix4();
  list.forEach(([x, y, z, w, h, d], i) => {
    m.makeScale(w, h, d).setPosition(x, y, z);
    mesh.setMatrixAt(i, m);
  });
  mesh.frustumCulled = false;
  return mesh;
}

/** 奥の空に揺れるオーロラのような光のカーテン */
function makeAurora(shared) {
  const group = new THREE.Group();
  const mk = (seed, y, z, strength, hue) => {
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...shared, uSeed: { value: seed }, uStrength: { value: strength }, uHue: { value: hue } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying float vInf;
        uniform float uSeed;
        uniform vec2 uCursor;
        uniform float uCursorAmt, uAspect;
        ${GLSL}
        void main() {
          vec3 p = position;
          float x = p.x;
          p.y += sin(x * 0.006 + uTime * 0.22 + uSeed) * 22.0 + sin(x * 0.017 - uTime * 0.35 + uSeed * 2.0) * 8.0;
          p.z += sin(x * 0.004 + uTime * 0.12 + uSeed * 3.0) * 70.0;
          // 指・カーソルの真上あたりは明るくなり、波打つ（画面上の距離で判定）
          vec4 c0 = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          vec2 s = c0.xy / c0.w * 0.5 + 0.5;
          float dx = (s.x - uCursor.x) * uAspect;
          float dy = s.y - uCursor.y;
          float inf = exp(-dx * dx / 0.05) * mix(0.6, 1.0, exp(-dy * dy / 0.1)) * uCursorAmt;
          p.y += inf * (14.0 + sin(x * 0.05 - uTime * 3.2 + uSeed) * 12.0);
          p.z += inf * sin(x * 0.025 + uTime * 2.0) * 30.0;
          vUv = uv;
          vInf = inf;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying float vInf;
        uniform float uSeed, uStrength, uHue;
        ${GLSL}
        void main() {
          float y = vUv.y;
          float curtain = smoothstep(0.0, 0.1, y) * pow(1.0 - y, 1.8);
          // 縦に走る光の筋（ゆっくり流れる）
          float rays = 0.35 + 0.65 * noise(vec2(vUv.x * 90.0 + uSeed * 10.0, uTime * 0.25 + uSeed));
          rays *= 0.6 + 0.4 * noise(vec2(vUv.x * 14.0 - uTime * 0.05, uSeed));
          float fx = smoothstep(0.0, 0.2, vUv.x) * (1.0 - smoothstep(0.8, 1.0, vUv.x));
          // 指・カーソルの近く：光の筋が細かく速くきらめく
          rays = mix(rays, 0.45 + 0.75 * noise(vec2(vUv.x * 220.0 + uSeed * 7.0, uTime * 1.8)), vInf * 0.7);
          vec3 c = mix(mix(MINT, CYAN, uHue), vec3(0.55, 0.5, 1.0), smoothstep(0.45, 1.0, y) * 0.5);
          c = mix(c, vec3(0.75, 1.0, 0.92), vInf * 0.35);
          float a = curtain * rays * fx * uStrength * smoothstep(0.35, 1.0, uReveal) * (1.0 + vInf * 2.4);
          // 下の縁は明るく
          a += smoothstep(0.0, 0.03, y) * (1.0 - smoothstep(0.03, 0.12, y)) * fx * uStrength * 0.6 * rays * smoothstep(0.35, 1.0, uReveal);
          gl_FragColor = vec4(c * a, a);
        }`,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1500, 150, 240, 1), mat);
    m.position.set(0, y, z);
    m.frustumCulled = false;
    return m;
  };
  group.add(mk(0.0, 95, -620, 0.7, 0.2));
  group.add(mk(2.3, 125, -680, 0.5, 0.8));
  group.add(mk(4.7, 75, -560, 0.38, 0.5));
  return group;
}

/** 奥に浮かぶ光の輪（回した方向に回る） */
function makePortal(shared) {
  const group = new THREE.Group();
  const mk = (radius, tube, dash, speed, tilt, color) => {
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...shared, uDash: { value: dash }, uSpeed: { value: speed }, uCol: { value: new THREE.Color(...color) } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform float uDash, uSpeed; uniform vec3 uCol;
        ${GLSL}
        void main() {
          float u = vUv.x + uSwirl * uSpeed * 0.03;
          float seg = step(0.35, fract(u * uDash));
          float vis = smoothstep(0.0, 1.0, (uReveal - 0.25) / 0.6);
          float sweep = smoothstep(fract(u) - 0.02, fract(u), vis);
          float a = (0.35 + 0.65 * seg) * sweep * (0.8 + 0.2 * sin(uTime * 2.0 + vUv.x * 30.0));
          a += uEnergy * 0.15 * (1.0 - uReveal) * seg;
          gl_FragColor = vec4(uCol * a, a);
        }`,
    });
    const m = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 6, 240), mat);
    m.rotation.x = tilt;
    m.frustumCulled = false;
    return m;
  };
  group.add(mk(42, 0.28, 48, 1.0, 0, [0.35, 0.95, 1.0]));
  group.add(mk(50, 0.14, 120, -0.6, 0.08, [0.4, 1.0, 0.75]));
  group.add(mk(34, 0.1, 24, 1.6, -0.05, [0.8, 0.95, 1.0]));
  // 輪の中の淡い光
  const disc = new THREE.Mesh(new THREE.CircleGeometry(40, 64), new THREE.ShaderMaterial({
    uniforms: shared,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      ${GLSL}
      void main() {
        vec2 q = vUv - 0.5;
        float r = length(q) * 2.0;
        float a = exp(-r * r * 3.0) * 0.16 + (1.0 - smoothstep(0.85, 1.0, r)) * 0.05 * (0.6 + 0.4 * noise(q * 12.0 + uTime * 0.3));
        a *= smoothstep(0.3, 1.0, uReveal);
        gl_FragColor = vec4(mix(CYAN, MINT, r) * a, a);
      }`,
  }));
  disc.frustumCulled = false;
  group.add(disc);
  group.position.set(0, 40, -300);
  return group;
}

/** 空中を流れる光（手前へ） */
function makeStreaks(shared, R) {
  const geo = new THREE.PlaneGeometry(0.16, 10).rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: shared,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying float vD; varying float vId;
      ${GLSL}
      void main() {
        mat4 im = mat4(1.0);
        #ifdef USE_INSTANCING
          im = instanceMatrix;
        #endif
        vec3 ib = im[3].xyz;
        float id = hash(ib.xy * 1.7);
        float z = mod(ib.z + uTime * (25.0 + id * 45.0), 440.0) - 420.0;
        vec3 w = vec3(ib.x, ib.y, z) + mat3(im) * position;
        vUv = uv; vD = -z; vId = id;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying float vD; varying float vId;
      ${GLSL}
      void main() {
        float head = pow(vUv.y, 3.0);
        float a = head * (1.0 - smoothstep(300.0, 420.0, vD)) * smoothstep(-20.0, 10.0, vD) * smoothstep(0.4, 1.0, uReveal);
        vec3 c = vId > 0.85 ? vec3(1.0, 0.85, 0.6) : mix(CYAN, MINT, vId);
        gl_FragColor = vec4(c * a, a);
      }`,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, Q.streaks);
  const m = new THREE.Matrix4();
  for (let i = 0; i < Q.streaks; i++) {
    const x = (R() < 0.5 ? -1 : 1) * (4 + R() * 60);
    const y = 4 + R() * 44;
    m.makeTranslation(x, y, -R() * 420);
    mesh.setMatrixAt(i, m);
  }
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * 指・カーソルが通った所に残る光の粒（画面座標）。ふわっと漂いながら消えていく
 */
function makeDustTrail() {
  const N = MOBILE ? 220 : 360;
  const start = new Float32Array(N * 2);
  const vel = new Float32Array(N * 2);
  const meta = new Float32Array(N * 4).fill(-100); // 生まれた時刻・寿命・大きさ・ゆらぎ
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  g.setAttribute('aStart', new THREE.BufferAttribute(start, 2));
  g.setAttribute('aVel', new THREE.BufferAttribute(vel, 2));
  g.setAttribute('aMeta', new THREE.BufferAttribute(meta, 4));
  const uniforms = { uTime: { value: 0 }, uDpr: { value: 1 } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec2 aStart, aVel;
      attribute vec4 aMeta;
      uniform float uTime, uDpr;
      varying float vA;
      varying vec3 vC;
      void main() {
        float age = uTime - aMeta.x;
        float life = aMeta.y;
        float k = age / life;
        if (age < 0.0 || k > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vA = 0.0; return; }
        // ゆっくり減速しながら漂う
        float tt = life * 0.9 * (1.0 - exp(-age / (life * 0.9)));
        vec2 p = aStart + aVel * tt + vec2(sin(age * 2.1 + aMeta.w * 30.0) * 5.0, 0.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 0.0, 1.0);
        float tw = 0.65 + 0.35 * sin(age * 9.0 + aMeta.w * 50.0);
        vA = smoothstep(0.0, 0.12, age) * pow(1.0 - k, 1.4) * tw;
        gl_PointSize = aMeta.z * (1.0 - k * 0.45) * uDpr;
        float s = aMeta.w;
        vC = s < 0.55 ? vec3(0.4, 1.0, 0.75) : s < 0.9 ? vec3(0.35, 0.92, 1.0) : s < 0.97 ? vec3(0.95, 1.0, 1.0) : vec3(0.7, 0.6, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      varying vec3 vC;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = (pow(max(0.0, 1.0 - d), 2.2) * 0.75 + exp(-d * d * 18.0) * 0.7) * vA;
        if (a < 0.004) discard;
        gl_FragColor = vec4(vC * 1.5, a); // 加算合成（明るさ＝色×a）
      }`,
  });
  const mesh = new THREE.Points(g, mat);
  mesh.frustumCulled = false;

  let head = 0, last = null;
  const spawn = (x, y, t) => {
    const i = head;
    head = (head + 1) % N;
    const a = Math.random() * Math.PI * 2, sp = 6 + Math.random() * 22;
    start[i * 2] = x + (Math.random() - 0.5) * 8;
    start[i * 2 + 1] = y + (Math.random() - 0.5) * 8;
    vel[i * 2] = Math.cos(a) * sp;
    vel[i * 2 + 1] = Math.sin(a) * sp * 0.6 + 10 + Math.random() * 16; // 少し上へ昇る
    meta[i * 4] = t;
    meta[i * 4 + 1] = 1.6 + Math.random() * 1.8;
    meta[i * 4 + 2] = 8 + Math.random() * (Math.random() < 0.15 ? 18 : 7);
    meta[i * 4 + 3] = Math.random();
  };
  let dirty = false;
  return {
    mesh,
    cut() { last = null; },
    add(x, y, t, fresh) {
      if (fresh || !last) {
        for (let k = 0; k < 6; k++) spawn(x, y, t);
      } else {
        const d = Math.hypot(x - last.x, y - last.y);
        if (d < 4) return;
        const n = Math.min(7, Math.max(1, Math.round(d / 6)));
        for (let k = 1; k <= n; k++) spawn(last.x + (x - last.x) * k / n, last.y + (y - last.y) * k / n, t);
      }
      last = { x, y };
      dirty = true;
    },
    update(t, dpr) {
      uniforms.uTime.value = t;
      uniforms.uDpr.value = dpr;
      if (!dirty) return;
      dirty = false;
      for (const k of ['aStart', 'aVel', 'aMeta']) g.attributes[k].needsUpdate = true;
    },
  };
}

/** 仕上げ：周辺減光・現れる瞬間の光 */
function makePost(shared) {
  const uniforms = { uTime: shared.uTime, uAspect: { value: 16 / 9 }, uFlash: { value: 0 } };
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
      uniform float uAspect, uFlash, uTime;
      void main() {
        vec2 q = (vUv - 0.5) * vec2(uAspect, 1.0);
        float vig = smoothstep(0.45, 1.25, length(q)) * 0.55;
        float scan = (0.5 + 0.5 * sin(vUv.y * 900.0)) * 0.025; // うっすら走査線
        vec3 flash = vec3(0.55, 0.95, 1.0) * uFlash * exp(-dot(q, q) * 2.0);
        gl_FragColor = vec4(flash, vig + scan);
      }`,
  });
  const scene = new THREE.Scene();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  scene.add(quad);
  return { scene, camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), uniforms };
}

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

/* ------------------------------------------------------------------ 起動 */

if (header) {
  start().catch((e) => {
    console.warn('[hero-future]', e);
    restore();
  });
} else {
  root.classList.remove('hero-pending');
}

