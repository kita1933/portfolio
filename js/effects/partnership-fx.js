/**
 * 「Partnership by りりりCreative Office」の WebGL 表現
 *
 *  - 文字をテクスチャにして GLSL で描画（HTMLの文字は読み上げ・検索用にそのまま残す）
 *  - 登場：ノイズで溶け出すように左から現れ、境目が淡く光る
 *  - 常時：光の筋がゆっくり流れる／文字から小さな光の粒が立ちのぼる／マウスの近くが明るくなる
 *  - 画面外・タブ非表示では停止。「視差効果を減らす」設定では静止表示
 *  - WebGL が使えない場合は何もしない（元の文字のまま）
 */
import * as THREE from 'three';

const el = document.querySelector('.partnership');
if (el) start(el).catch((e) => console.warn('[partnership-fx]', e));

async function start(el) {
  try {
    await setup(el);
  } catch (e) {
    // 途中で失敗した場合は元の文字表示に戻す
    el.classList.remove('is-fx');
    if (el.dataset.text && !el.textContent.trim()) {
      el.prepend(el.dataset.text);
      el.removeAttribute('role');
      el.removeAttribute('aria-label');
    }
    el.style.width = '';
    el.style.height = '';
    el.querySelectorAll('.pfx-canvas').forEach((c) => c.remove());
    throw e;
  }
}

async function setup(el) {
  const text = el.textContent.trim().replace(/\s+/g, ' ');
  const m = text.match(/^(Partnership by)\s*(.*)$/i);
  const line1 = (m ? m[1] : '').toUpperCase();
  const line2 = (m ? m[2] : text).replace(/(りりり)(?=\S)/, '$1 ');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const PAD = 36; // 光や粒子がはみ出す余白（CSS px。css の .pfx-canvas の位置と同じ値）

  try {
    await Promise.all([document.fonts.load('300 20px Inter'), document.fonts.load('400 20px Inter')]);
  } catch (e) { /* フォントが無くても続行 */ }

  // ---- WebGL 準備 ----
  const canvas = document.createElement('canvas');
  canvas.className = 'pfx-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'low-power' });
  } catch (e) {
    return; // WebGL非対応：元の文字のまま
  }
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
  const uniforms = {
    uText: { value: null },
    uTime: { value: 0 },
    uReveal: { value: reduced ? 1.2 : 0 },
    uMouse: { value: new THREE.Vector2(-10, -10) },
    uRes: { value: new THREE.Vector2(1, 1) },
    uMotion: { value: reduced ? 0 : 1 },
  };
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0),
    new THREE.ShaderMaterial({ uniforms, vertexShader: PLANE_VS, fragmentShader: PLANE_FS, transparent: true, depthTest: false, premultipliedAlpha: true }),
  );
  scene.add(plane);

  const sparkUniforms = { uTime: uniforms.uTime, uReveal: uniforms.uReveal, uRes: uniforms.uRes, uPx: { value: 1 } };
  const sparks = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.ShaderMaterial({ uniforms: sparkUniforms, vertexShader: SPARK_VS, fragmentShader: SPARK_FS, transparent: true, depthTest: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true }),
  );
  if (!reduced) scene.add(sparks);

  // ---- 文字のレイアウトとテクスチャ ----
  let W = 0, H = 0, texture = null;
  function layout() {
    // 光の余白(PAD)を含めても画面幅を超えないようにする
    const avail = Math.max(160, el.parentElement.clientWidth - PAD * 2);
    const base = parseFloat(getComputedStyle(el).fontSize) || 20;
    let f2 = base * 1.45;
    const f1 = Math.max(10, base * 0.56);
    const meas = document.createElement('canvas').getContext('2d');
    const font2 = (s) => `300 ${s}px Inter, "Hiragino Sans", "Noto Sans JP", "Yu Gothic", sans-serif`;
    const font1 = `400 ${f1}px Inter, "Hiragino Sans", sans-serif`;
    const track2 = 0.08, track1 = 0.42;
    const widthOf = (ctx, str, font, size, track) => { ctx.font = font; return ctx.measureText(str).width + track * size * Math.max(0, [...str].length - 1); };
    let w2 = widthOf(meas, line2, font2(f2), f2, track2);
    if (w2 > avail) { f2 *= avail / w2; w2 = widthOf(meas, line2, font2(f2), f2, track2); }
    const w1 = line1 ? widthOf(meas, line1, font1, f1, track1) : 0;
    const gap = f1 * 0.9;
    const contentW = Math.ceil(Math.max(w1, w2));
    const contentH = Math.ceil((line1 ? f1 * 1.2 + gap : 0) + f2 * 1.3);
    W = contentW + PAD * 2;
    H = contentH + PAD * 2;

    // 要素の大きさを新しい文字組みに合わせる（周りのレイアウトが崩れないように）
    el.style.height = `${contentH}px`;
    el.style.width = `${contentW}px`;
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(W, H, false);
    uniforms.uRes.value.set(W, H);
    sparkUniforms.uPx.value = dpr;

    // r = 文字、g = ぼかした文字（光・影用）
    const cw = Math.round(W * dpr), ch = Math.round(H * dpr);
    const draw = (blur) => {
      const c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      const ctx = c.getContext('2d');
      ctx.scale(dpr, dpr);
      if (blur) ctx.filter = `blur(${blur}px)`;
      ctx.fillStyle = '#fff';
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'center';
      let y = PAD;
      if (line1) {
        ctx.font = font1;
        if ('letterSpacing' in ctx) ctx.letterSpacing = `${track1 * f1}px`;
        y += f1 * 1.0;
        ctx.fillText(line1, W / 2 + (track1 * f1) / 2, y);
        y += f1 * 0.2 + gap;
      }
      ctx.font = font2(f2);
      if ('letterSpacing' in ctx) ctx.letterSpacing = `${track2 * f2}px`;
      y += f2 * 1.0;
      ctx.fillText(line2, W / 2 + (track2 * f2) / 2, y);
      return ctx.getImageData(0, 0, cw, ch).data;
    };
    const sharp = draw(0);
    const soft = draw(Math.max(4, f2 * 0.35));
    // WebGLのテクスチャは下から上の順なので、行を上下反転して詰める
    const data = new Uint8Array(cw * ch * 4);
    const pts = [];
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const i = (y * cw + x) * 4;
        const o = ((ch - 1 - y) * cw + x) * 4;
        data[o] = sharp[i + 3];
        data[o + 1] = soft[i + 3];
        data[o + 3] = 255;
        if (sharp[i + 3] > 160 && Math.random() < 0.02) pts.push(y * cw + x);
      }
    }
    if (texture) texture.dispose();
    texture = new THREE.DataTexture(data, cw, ch, THREE.RGBAFormat);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    uniforms.uText.value = texture;

    // 光の粒：文字の上の点から生まれる
    const N = Math.min(140, pts.length);
    const pos = new Float32Array(N * 3);
    const seed = new Float32Array(N * 2);
    for (let k = 0; k < N; k++) {
      const p = pts[Math.floor(Math.random() * pts.length)];
      pos[k * 3] = (p % cw) / cw;
      pos[k * 3 + 1] = 1 - Math.floor(p / cw) / ch;
      seed[k * 2] = Math.random();
      seed[k * 2 + 1] = Math.random();
    }
    sparks.geometry.dispose();
    sparks.geometry = new THREE.BufferGeometry();
    sparks.geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    sparks.geometry.setAttribute('aSeed', new THREE.BufferAttribute(seed, 2));
  }
  layout();
  // 準備がすべて成功してから、HTMLの文字を WebGL 表示に切り替える
  // HTMLの文字は取り除く（長押し・選択で浮かび上がらないように）。読み上げ用に aria-label に残す
  el.dataset.text = text;
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', text);
  [...el.childNodes].forEach((n) => { if (n.nodeType === 3) n.remove(); });
  el.appendChild(canvas);
  el.classList.add('is-fx');

  // ---- マウス ----
  const mouse = { x: -10, y: -10, tx: -10, ty: -10 };
  window.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    mouse.tx = (e.clientX - r.left) / r.width;
    mouse.ty = 1 - (e.clientY - r.top) / r.height;
  }, { passive: true });

  // ---- 描画ループ（見えている間だけ） ----
  let visible = true, running = false, last = 0, t0 = -1;
  const frame = (now) => {
    if (!running) return;
    requestAnimationFrame(frame);
    if (now - last < 1000 / 45) return; // 小さな装飾なので45fpsで十分
    last = now;
    // トップがまだ真っ暗（粒子を集める前）の間は登場演出を始めない
    const root = document.documentElement;
    if (t0 < 0 || (root.classList.contains('hero-pending') && !root.classList.contains('hero-revealed'))) t0 = now;
    const t = (now - t0) / 1000;
    uniforms.uTime.value = t;
    if (!reduced) uniforms.uReveal.value = Math.min(1.2, t / 3.4);
    mouse.x += (mouse.tx - mouse.x) * 0.12;
    mouse.y += (mouse.ty - mouse.y) * 0.12;
    uniforms.uMouse.value.set(mouse.x, mouse.y);
    renderer.render(scene, camera);
  };
  const update = () => {
    const should = visible && !document.hidden && !reduced;
    if (should && !running) { running = true; requestAnimationFrame(frame); }
    if (!should) running = false;
    if (reduced) renderer.render(scene, camera);
  };
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; update(); }).observe(el);
  document.addEventListener('visibilitychange', update);
  let rt;
  new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(() => { layout(); if (!running) renderer.render(scene, camera); }, 120); }).observe(el.parentElement);
  update();
}

/* ------------------------------------------------------------------ GLSL */

const PLANE_VS = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

const NOISE = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
`;

const PLANE_FS = /* glsl */ `
uniform sampler2D uText;
uniform float uTime, uReveal, uMotion;
uniform vec2 uMouse, uRes;
varying vec2 vUv;
${NOISE}
void main() {
  vec2 px = vUv * uRes;
  // ごくわずかな揺らぎ（水面越しのような質感）
  vec2 wob = vec2(fbm(px * 0.02 + uTime * 0.35) - 0.5, fbm(px * 0.02 - uTime * 0.3 + 7.0) - 0.5) * 1.2 * uMotion;
  vec4 t = texture2D(uText, vUv + wob / uRes);
  float a = t.r, glow = t.g;

  // 登場：ノイズで溶け出すように左から
  float n = fbm(px * 0.045);
  float front = vUv.x * 0.75 + n * 0.35;
  float vis = smoothstep(front - 0.04, front, uReveal);
  float edge = smoothstep(front - 0.12, front - 0.02, uReveal) * (1.0 - vis);

  // 光の筋（約6秒ごと、斜めに流れる）
  float cycle = fract(uTime / 6.0);
  float sweepX = mix(-0.3, 1.3, cycle);
  float sweep = exp(-pow((vUv.x - sweepX + (vUv.y - 0.5) * 0.35) * 7.0, 2.0)) * uMotion;

  // マウスの近くを照らす
  float md = length((vUv - uMouse) * uRes) / 140.0;
  float lamp = exp(-md * md) * uMotion;

  // 文字色：白を基調に、光が当たる所は淡い若葉色〜金色
  vec3 leaf = vec3(0.78, 1.0, 0.86);
  vec3 gold = vec3(1.0, 0.92, 0.72);
  vec3 col = mix(vec3(1.0), mix(leaf, gold, vUv.x), clamp(sweep * 0.9 + lamp * 0.5, 0.0, 1.0));
  col += sweep * 0.45 + lamp * 0.2;

  // 背景写真の上でも読めるよう、文字の下に柔らかい影
  float shadow = smoothstep(0.0, 0.6, glow) * 0.55 * vis;
  // 文字のまわりの淡い光
  float halo = glow * (0.12 + sweep * 0.6 + lamp * 0.35) * vis;
  vec3 haloCol = mix(vec3(0.55, 0.95, 0.7), gold, 0.4);
  // 登場時の境目の光
  vec3 edgeCol = vec3(0.7, 1.0, 0.8) * edge * (glow * 1.4 + a);

  float textA = a * vis;
  vec3 rgb = col * textA + haloCol * halo + edgeCol;
  float alpha = clamp(textA + shadow * (1.0 - textA) + halo * 0.6 + edge * glow, 0.0, 1.0);
  // 影は暗い色として下に敷く（premultiplied）
  rgb += vec3(0.01, 0.04, 0.025) * shadow * (1.0 - textA);
  gl_FragColor = vec4(rgb, alpha);
}
`;

const SPARK_VS = /* glsl */ `
attribute vec2 aSeed;
uniform float uTime, uReveal, uPx;
uniform vec2 uRes;
varying float vA;
varying float vHue;
void main() {
  float life = 3.5 + aSeed.y * 3.0;
  float ph = fract(uTime / life + aSeed.x);
  vec2 p = position.xy * uRes;
  p += vec2(sin((uTime + aSeed.x * 20.0) * 1.3) * 6.0 * ph, ph * (18.0 + aSeed.y * 22.0));
  vec2 uv = p / uRes;
  vA = sin(ph * 3.14159) * smoothstep(0.6, 1.1, uReveal) * (0.55 + 0.45 * aSeed.y);
  vHue = aSeed.x;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(uv, 0.0, 1.0);
  gl_PointSize = (2.0 + aSeed.y * 3.0) * uPx;
}
`;

const SPARK_FS = /* glsl */ `
varying float vA;
varying float vHue;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float s = smoothstep(0.5, 0.0, d);
  vec3 c = mix(vec3(0.6, 1.0, 0.72), vec3(1.0, 0.9, 0.65), vHue);
  gl_FragColor = vec4(c * s * vA, s * vA);
}
`;
