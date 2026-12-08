/**
 * トップ・Portfolio・Contact を「1画面ずつ」見せる
 *
 *  - ページはスクロールせず、トップ（header）だけが画面いっぱいに表示される
 *  - トップのナビで Portfolio / Contact を選ぶと、ロゴや文字が光の粒子にほどけて渦を巻き、
 *    暗いうちに移動 → 光の輪（Contact はボタンの形）にまとまる → 光がはじけて次の画面が現れる
 *  - Portfolio / Contact の画面では、下のナビ（TOP・PORTFOLIO・CONTACT）でどの画面へも移動できる
 *    （ブラウザの戻る／進むにも対応）
 *  - URL：#portfolio / #contact（共有リンク #works/<id> は Portfolio の画面で開く）
 *  - 縦が短い画面（スマホ横向きなど）では通常どおりスクロールできるページのまま
 *  - 動きを減らす設定では、光の演出の代わりに短い暗転で切り替える
 *  - JavaScript が無効の環境では、これまでどおり縦に並んだページ
 */
import { sampleTargets } from './hero-future.js';

const root = document.documentElement;
const header = document.querySelector('body > header');
const ig = document.getElementById('portfolio');
const list = document.getElementById('portfolio-list');
const contact = document.getElementById('contact');
const footer = document.querySelector('body > footer');
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const MOBILE = window.matchMedia('(max-width: 768px)').matches;
const LOCK = window.matchMedia('(min-height: 501px)'); // これより低い画面ではスクロールできるページのまま

if (header && contact) init();

function init() {
  root.classList.add('screens');
  try { history.scrollRestoration = 'manual'; } catch (e) { /* 無視 */ }

  let current = screenFromHash(location.hash) || 'top';
  let busy = false;
  let pending = null;

  // ---- 画面ごとの要素
  const galleryShown = () => !!ig && ig.offsetHeight > 0;
  const parts = (name) => {
    if (name === 'portfolio') return [ig, list].filter(Boolean);
    if (name === 'contact') return [contact, footer].filter(Boolean);
    return [header];
  };
  const anchor = (name) => (name === 'portfolio' ? (galleryShown() ? ig : list) : parts(name)[0]);
  const all = [header, ig, list, contact, footer].filter(Boolean);

  const jump = (name) => {
    // 表示時の演出（.fade-in の translateY）の影響を受けないよう、レイアウト上の位置で移動
    let el = anchor(name), y = 0;
    if (!el) return;
    for (; el; el = el.offsetParent) y += el.offsetTop;
    window.scrollTo(0, y);
  };
  const apply = (name) => {
    root.dataset.screen = name;
    links.forEach((l) => {
      if (l.dataset.screenLink === name) l.setAttribute('aria-current', 'page');
      else l.removeAttribute('aria-current');
    });
    const on = new Set(parts(name));
    // 見えていない画面にはフォーカスが移らないように（Tab で別の画面へスクロールしてしまうのを防ぐ）
    all.forEach((el) => { el.inert = LOCK.matches && !on.has(el); });
  };

  // ---- 下のナビ（Portfolio / Contact の画面から、どの画面へも移動できる）
  const nav = document.createElement('nav');
  nav.className = 'screen-nav';
  nav.setAttribute('aria-label', '画面の切り替え');
  nav.innerHTML = [['top', '#top', 'TOP'], ['portfolio', '#portfolio', 'PORTFOLIO'], ['contact', '#contact', 'CONTACT']]
    .map(([k, h, t]) => `<a href="${h}" data-screen-link="${k}"><span>${t}</span></a>`).join('');
  document.body.appendChild(nav);
  const links = [...nav.querySelectorAll('a')];

  // ---- 最初の画面
  apply(current);
  jump(current);
  requestAnimationFrame(() => jump(current));
  try { history.replaceState({ ...(history.state || {}), screen: current }, ''); } catch (e) { /* 無視 */ }

  // 画面の大きさが変わっても、今の画面の位置に合わせ直す
  let rt;
  const realign = () => {
    clearTimeout(rt);
    rt = setTimeout(() => { if (!busy && LOCK.matches) jump(current); }, 80);
  };
  window.addEventListener('resize', realign);
  if ('ResizeObserver' in window) new ResizeObserver(realign).observe(document.body);
  const onLock = () => { apply(current); realign(); };
  if (LOCK.addEventListener) LOCK.addEventListener('change', onLock);
  window.addEventListener('pageshow', () => { root.classList.remove('hero-warping'); realign(); });

  // ---- 切り替え
  const go = async (name, push) => {
    if (busy) { pending = name; return; }
    if (name === current) return;
    if (push) {
      const url = name === 'top' ? location.pathname + location.search : `#${name}`;
      try { history.pushState({ screen: name, from: current }, '', url); } catch (e) { /* 無視 */ }
    }
    busy = true;
    const from = current;
    await transition(from, name, () => {
      current = name;
      apply(name);
      jump(name);
    });
    busy = false;
    if (pending && pending !== current) {
      const next = pending;
      pending = null;
      go(next, false);
    }
    pending = null;
  };

  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest('a[href^="#"]');
    if (!a) return;
    const href = a.getAttribute('href');
    if (!/^#(top|portfolio|portfolio-list|contact)$/.test(href)) return;
    const name = screenFromHash(href);
    e.preventDefault();
    if (name === current) return;
    // トップから来た画面で「TOP」を選んだ時は履歴を戻る（戻るボタンと同じ動き）
    if (name === 'top' && history.state && history.state.screen === current && history.state.from === 'top') {
      history.back();
      return;
    }
    go(name, true);
  });

  window.addEventListener('popstate', (e) => {
    const s = e.state || {};
    const name = s.igWork ? 'portfolio' : (s.screen || screenFromHash(location.hash) || 'top');
    go(name, false);
  });
}

function screenFromHash(hash) {
  if (!hash || hash === '#' || hash === '#top') return 'top';
  if (hash === '#portfolio' || hash === '#portfolio-list' || hash.startsWith('#works/')) return 'portfolio';
  if (hash === '#contact') return 'contact';
  return null;
}

/* ------------------------------------------------------------------ 切り替えの演出 */

function transition(from, to, swap) {
  if (REDUCED) return fade(swap);
  return warp(from, to, swap).catch(() => { swap(); });
}

/** 動きを減らす設定：短い暗転 */
function fade(swap) {
  return new Promise((done) => {
    const el = document.createElement('div');
    el.className = 'screen-fade';
    document.body.appendChild(el);
    requestAnimationFrame(() => {
      el.classList.add('is-on');
      setTimeout(() => {
        swap();
        el.classList.remove('is-on');
        setTimeout(() => { el.remove(); done(); }, 260);
      }, 260);
    });
  });
}

/**
 * 光の粒子で切り替える（画面全体に重ねた 2D canvas）
 *  0.0〜1.1秒  今の画面のロゴ・文字が光の粒子にほどけ、渦を巻きながら画面を暗くする
 *  1.1秒       暗いうちに次の画面へ移動
 *  1.1〜1.7秒  粒子が光の輪（Contact はボタンを囲む形）にまとまる
 *  1.7〜3.0秒  光がはじけ、輪の中心から広がる穴の向こうに次の画面が現れる
 */
function warp(from, to, swap) {
  return new Promise((done) => {
    const vw = window.innerWidth, vh = window.innerHeight;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const cv = document.createElement('canvas');
    cv.className = 'screen-warp';
    cv.setAttribute('aria-hidden', 'true');
    cv.width = Math.round(vw * dpr);
    cv.height = Math.round(vh * dpr);
    cv.style.width = `${vw}px`;
    cv.style.height = `${vh}px`;
    const ctx = cv.getContext('2d');
    if (!ctx) { swap(); done(); return; }

    // 粒子の出発点：トップからはロゴ・文字の形、それ以外は画面に散らばる光
    let raw = [];
    if (from === 'top' && root.classList.contains('hero-revealed')) {
      const hr = header.getBoundingClientRect();
      try {
        raw = sampleTargets(hr.width, hr.height).map((p) => [hr.left + p[0], hr.top + (hr.height - p[1]), p[2]]);
      } catch (e) { raw = []; }
    }
    const COUNT = MOBILE ? 1200 : 2200;
    const c1 = { x: vw / 2, y: vh / 2 };
    const ring = Math.min(vw, vh) * 0.2;
    const P = [];
    for (let i = 0; i < COUNT; i++) {
      let x, y, k;
      if (raw.length && i < COUNT * 0.8) {
        const p = raw[(Math.random() * raw.length) | 0];
        [x, y, k] = p;
      } else {
        x = Math.random() * vw;
        y = Math.random() * vh;
        k = Math.random() < 0.25 ? 0 : 3;
      }
      const s = Math.random(), s2 = Math.random();
      const th0 = Math.atan2(y - c1.y, x - c1.x);
      const thA = th0 + 2.6 + s * 2.2;
      P.push({ x, y, k, s, s2, th0, r0: Math.hypot(x - c1.x, y - c1.y), thA, thB: thA + 3.2, rA: ring * (0.5 + 0.95 * s2), size: 2.2 + s2 * 3.6 });
    }
    const SP = [sprite([90, 255, 130]), sprite([225, 248, 255]), sprite([225, 248, 255]), sprite([110, 240, 230])];

    const clamp = (v) => Math.min(1, Math.max(0, v));
    const inOut = (v) => v * v * (3 - 2 * v);
    const out3 = (v) => 1 - Math.pow(1 - v, 3);
    const T1 = 1.1, T2 = 1.7, T3 = 3.0;
    // 移動後に粒子がまとまる形（Portfolio・トップ＝画面中央の輪、Contact＝ボタンを囲む形）
    let c2 = c1, rx2 = ring, ry2 = ring * 0.8, far = Math.hypot(vw, vh) * 0.62;
    let swapped = false;
    const t0 = performance.now();

    document.body.appendChild(cv);
    if (from === 'top') root.classList.add('hero-warping');

    const frame = (now) => {
      const t = (now - t0) / 1000;
      if (!swapped && t >= T1) {
        swapped = true;
        root.classList.remove('hero-warping');
        swap();
        const btn = to === 'contact' && document.querySelector('.contact-cta');
        if (btn) {
          const r = btn.getBoundingClientRect();
          if (r.width && r.top > -r.height && r.top < vh) {
            c2 = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            rx2 = r.width / 2 + 16;
            ry2 = r.height / 2 + 16;
          }
        }
        far = Math.max(
          Math.hypot(c2.x, c2.y), Math.hypot(vw - c2.x, c2.y),
          Math.hypot(c2.x, vh - c2.y), Math.hypot(vw - c2.x, vh - c2.y),
        ) * 1.05;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, vw, vh);

      // 暗幕 → 光の輪の中心から穴が広がって次の画面が見える
      ctx.fillStyle = `rgba(0, 3, 6, ${inOut(clamp(t / T1))})`;
      ctx.fillRect(0, 0, vw, vh);
      if (t > T2) {
        const hole = out3(clamp((t - T2) / (T3 - T2 - 0.15))) * far;
        if (hole > 1) {
          ctx.globalCompositeOperation = 'destination-out';
          const g = ctx.createRadialGradient(c2.x, c2.y, 0, c2.x, c2.y, hole);
          g.addColorStop(0, 'rgba(0,0,0,1)');
          g.addColorStop(0.72, 'rgba(0,0,0,1)');
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, vw, vh);
        }
      }

      // 光の粒子
      ctx.globalCompositeOperation = 'lighter';
      for (const p of P) {
        let x, y, a, sz = p.size;
        if (t < T1) {
          const e = inOut(clamp((t - p.s * 0.3) / (T1 - 0.3)));
          const th = p.th0 + (p.thA - p.th0) * e * e;
          const rr = p.r0 + (p.rA - p.r0) * e;
          x = c1.x + Math.cos(th) * rr;
          y = c1.y + Math.sin(th) * rr * (1 - 0.2 * e);
          a = 0.75 + 0.25 * e;
        } else if (t < T2) {
          const v = inOut(clamp((t - T1) / (T2 - T1)));
          const th = p.thA + (p.thB - p.thA) * v;
          const k = 0.94 + 0.12 * p.s2;
          const cx = c1.x + (c2.x - c1.x) * v, cy = c1.y + (c2.y - c1.y) * v;
          x = cx + Math.cos(th) * (p.rA + (rx2 * k - p.rA) * v);
          y = cy + Math.sin(th) * (p.rA * 0.8 + (ry2 * k - p.rA * 0.8) * v);
          a = 1;
          sz *= 1 + 0.35 * v;
        } else {
          const w = clamp((t - T2) / (T3 - T2));
          const th = p.thB + w * (0.6 + p.s);
          const grow = out3(w) * far * (0.35 + 0.6 * p.s);
          const k = 0.94 + 0.12 * p.s2;
          x = c2.x + Math.cos(th) * (rx2 * k + grow);
          y = c2.y + Math.sin(th) * (ry2 * k + grow);
          a = 1 - Math.pow(w, 1.4);
          sz *= 1.35;
        }
        ctx.globalAlpha = a * (0.6 + 0.4 * Math.sin(t * 9 + p.s * 40));
        ctx.drawImage(SP[p.k] || SP[3], x - sz, y - sz, sz * 2, sz * 2);
      }
      // 光がはじける瞬間のフラッシュ
      if (t > T2) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = `rgba(150, 255, 235, ${0.28 * Math.exp(-(t - T2) * 5)})`;
        ctx.fillRect(0, 0, vw, vh);
      }

      if (t < T3) requestAnimationFrame(frame);
      else {
        cv.remove();
        done();
      }
    };
    requestAnimationFrame(frame);
  });
}

/** 光の粒の絵（白い芯のまわりに色のにじみ） */
function sprite([r, g, b]) {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.2, `rgba(${r},${g},${b},0.9)`);
  gr.addColorStop(0.5, `rgba(${r},${g},${b},0.22)`);
  gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
  x.fillStyle = gr;
  x.fillRect(0, 0, 32, 32);
  return c;
}
