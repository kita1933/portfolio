/**
 * Contact ― 押したくなるボタンの演出
 *
 *  - 背景：光の粒子が渦を巻きながらボタンへ吸い込まれていく（2D canvas）
 *  - ボタンに近づくと、粒子の流れが速く明るくなり、ボタンがカーソルへ少し引き寄せられる（PC）
 *  - 押すと、押した所から光が広がり、粒子がはじけてからフォームへ移動
 *  - 画面に見えている時だけ動かす。「視差効果を減らす」設定では静止
 */
const section = document.getElementById('contact');
const cta = section && section.querySelector('.contact-cta');
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const FINE = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
const MOBILE = window.matchMedia('(max-width: 768px)').matches;

if (section && cta) {
  bindButton();
  try { startParticles(); } catch (e) { console.warn('[contact-fx]', e); }
}

/* ------------------------------------------------------------------ ボタン */
let burstAt = -1;
let hover = 0, hoverTarget = 0;

function bindButton() {
  // カーソルへ少し引き寄せられる
  if (FINE && !REDUCED) {
    section.addEventListener('pointermove', (e) => {
      const r = cta.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const dx = e.clientX - cx, dy = e.clientY - cy;
      const reach = Math.max(r.width, r.height) * 1.1;
      const d = Math.hypot(dx, dy);
      if (d < reach) {
        const k = 1 - d / reach;
        cta.style.setProperty('--mx', `${(dx * 0.22 * k).toFixed(1)}px`);
        cta.style.setProperty('--my', `${(dy * 0.3 * k).toFixed(1)}px`);
        hoverTarget = Math.min(1, k * 1.6);
      } else release();
    });
    section.addEventListener('pointerleave', release);
  }
  cta.addEventListener('focus', () => { hoverTarget = 1; });
  cta.addEventListener('blur', release);

  cta.addEventListener('click', (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const r = cta.getBoundingClientRect();
    const x = (e.clientX || r.left + r.width / 2) - r.left, y = (e.clientY || r.top + r.height / 2) - r.top;
    const rp = document.createElement('span');
    rp.className = 'contact-cta__ripple';
    rp.style.left = `${x}px`;
    rp.style.top = `${y}px`;
    cta.appendChild(rp);
    setTimeout(() => rp.remove(), 800);
    if (REDUCED) return; // そのまま移動
    e.preventDefault();
    cta.classList.add('is-launch');
    burstAt = performance.now();
    const href = cta.href;
    setTimeout(() => { window.location.href = href; }, 520);
  });
  // 戻るボタンで戻ってきた時（ページが保存されていた場合）は元の状態に
  window.addEventListener('pageshow', () => {
    cta.classList.remove('is-launch');
    burstAt = -1;
    release();
  });
}

function release() {
  cta.style.setProperty('--mx', '0px');
  cta.style.setProperty('--my', '0px');
  hoverTarget = document.activeElement === cta ? 1 : 0;
}

/* ------------------------------------------------------------------ 背景の光の粒子 */
function startParticles() {
  const canvas = document.createElement('canvas');
  canvas.className = 'contact-fx';
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  section.prepend(canvas);

  const N = MOBILE ? 90 : 170;
  let W = 0, H = 0, dpr = 1, cx = 0, cy = 0, bw = 120, bh = 40, maxR = 400;
  const P = [];
  const spawn = (p, anywhere) => {
    p.th = Math.random() * Math.PI * 2;
    p.r = anywhere ? bw * 0.7 + Math.random() * (maxR - bw * 0.7) : maxR * (0.85 + Math.random() * 0.25);
    p.v = 0.35 + Math.random() * 0.65; // 吸い込まれる速さ
    p.w = 0.5 + Math.random() * 0.7; // 回る速さ
    p.size = 0.8 + Math.random() * 1.8;
    p.hue = Math.random();
    p.px = p.py = null;
    p.out = 0;
  };
  for (let i = 0; i < N; i++) { const p = {}; spawn(p, true); P.push(p); }

  const resize = () => {
    const r = section.getBoundingClientRect();
    W = r.width;
    H = r.height;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(W * dpr));
    canvas.height = Math.max(1, Math.round(H * dpr));
    const b = cta.getBoundingClientRect();
    cx = b.left - r.left + b.width / 2;
    cy = b.top - r.top + b.height / 2;
    bw = b.width;
    bh = b.height;
    maxR = Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy)) * 1.05;
  };

  let last = 0, running = false, visible = false;
  const draw = (now) => {
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;
    hover += (hoverTarget - hover) * Math.min(1, dt * 4);
    const burst = burstAt < 0 ? 0 : (now - burstAt) / 1000;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    const speed = 1 + hover * 1.8;
    const ell = bh / Math.max(1, bw);
    const sy = 0.55 + 0.25 * (1 - Math.min(1, ell * 2)); // 渦を横長の楕円に（ボタンの形に合わせる）
    for (const p of P) {
      if (burst > 0) {
        p.out += dt * (900 + p.v * 900) * Math.exp(-burst * 2);
        p.r += p.out * dt * 8;
      } else {
        // 中心に近いほど速く回る（渦）
        p.r -= dt * p.v * 60 * speed * (0.6 + 120 / (p.r + 60));
        p.th += dt * p.w * speed * (0.25 + 90 / (p.r + 40));
      }
      const x = cx + Math.cos(p.th) * p.r;
      const y = cy + Math.sin(p.th) * p.r * sy;
      // ボタンの縁に届いたら、また外側から
      const inside = Math.abs(x - cx) < bw / 2 + 4 && Math.abs(y - cy) < bh / 2 + 4;
      if (burst <= 0 && (inside || p.r < 8)) { spawn(p, false); continue; }
      const near = Math.max(0, 1 - p.r / (maxR * 0.7));
      const a = (0.25 + 0.75 * near) * (0.55 + 0.45 * hover) * (burst > 0 ? Math.max(0, 1 - burst * 1.8) : 1);
      const col = p.hue < 0.3 ? `rgba(110,255,150,${a})` : `rgba(127,246,228,${a})`;
      // 尾を引く光
      if (p.px !== null) {
        ctx.strokeStyle = col;
        ctx.lineWidth = p.size * 0.9;
        ctx.beginPath();
        ctx.moveTo(p.px, p.py);
        ctx.lineTo(x, y);
        ctx.stroke();
      }
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x, y, p.size * (1 + near * 0.6), 0, Math.PI * 2);
      ctx.fill();
      p.px = x;
      p.py = y;
    }
    // ボタンの奥の光
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, bw * (0.9 + hover * 0.3));
    g.addColorStop(0, `rgba(80,255,220,${0.1 + hover * 0.12 + (burst > 0 ? Math.max(0, 0.5 - burst) : 0)})`);
    g.addColorStop(1, 'rgba(80,255,220,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - bw * 1.3, cy - bw * 1.3, bw * 2.6, bw * 2.6);

    if (running) requestAnimationFrame(draw);
  };

  const setRun = () => {
    const want = visible && !document.hidden && !REDUCED;
    if (want && !running) {
      running = true;
      last = 0;
      requestAnimationFrame(draw);
    } else if (!want) running = false;
  };

  resize();
  if (REDUCED) {
    // 静止：粒子をばらまいた1枚だけ描く
    requestAnimationFrame((t) => { running = false; draw(t); });
  }
  new ResizeObserver(() => { resize(); if (REDUCED) draw(performance.now()); }).observe(section);
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; setRun(); }).observe(section);
  document.addEventListener('visibilitychange', setRun);
}
