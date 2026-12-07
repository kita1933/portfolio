import { CONFIG } from './config.js';
import { CATEGORIES } from '../data/works.js';
import { computePlayerLayout } from './playerLayout.js';

/* =========================================================
   YouTube IFrame Player API の遅延読み込み
   （最初に作品が選ばれた時だけ読み込む）
   ========================================================= */
let apiPromise = null;
export function loadYouTubeAPI(timeoutMs = CONFIG.youtube.apiTimeoutMs) {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => fail(new Error('YouTube API timeout')), timeoutMs);
    function fail(err) {
      clearTimeout(timer);
      apiPromise = null; // 次回は再試行できるように
      reject(err);
    }
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timer);
      if (typeof prev === 'function') prev();
      resolve(window.YT);
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => fail(new Error('YouTube API load error'));
    document.head.appendChild(s);
  });
  return apiPromise;
}

const ICON_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg>';

/**
 * 動画再生用のHTMLレイヤー（3Dの上に重ねる）
 *  - 画面中央に大きなプレイヤー / 左上に作品名・カテゴリー / 右上に閉じる / 下に説明
 *  - プレイヤーは開くたびに生成し、閉じると必ず停止・破棄する
 */
export class VideoOverlay {
  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'ig-player';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');
    this.el.setAttribute('aria-labelledby', 'ig-player-title');
    this.el.setAttribute('aria-hidden', 'true');
    this.el.innerHTML = `
      <div class="ig-player__backdrop"></div>
      <header class="ig-player__head">
        <span class="ig-player__cat"></span>
        <h2 class="ig-player__title" id="ig-player-title"></h2>
      </header>
      <div class="ig-player__frame">
        <span class="ig-player__spinner" aria-hidden="true"></span>
        <div class="ig-player__fallback">
          <p>動画を読み込めませんでした</p>
          <a target="_blank" rel="noopener noreferrer">YouTubeで見る</a>
        </div>
      </div>
      <p class="ig-player__desc"></p>
      <button type="button" class="ig-player__close" aria-label="動画を閉じる">${ICON_CLOSE}</button>
    `;
    document.body.appendChild(this.el);
    this.q = (s) => this.el.querySelector(s);
    this.backdrop = this.q('.ig-player__backdrop');
    this.head = this.q('.ig-player__head');
    this.frame = this.q('.ig-player__frame');
    this.desc = this.q('.ig-player__desc');
    this.closeBtn = this.q('.ig-player__close');
    this.fallbackLink = this.q('.ig-player__fallback a');

    this.player = null;
    this.work = null;
    this.mount = null;
    this.wantPlay = false;
    this.session = 0;

    this.closeBtn.addEventListener('click', () => this.onCloseRequest && this.onCloseRequest());
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (this.onCloseRequest) this.onCloseRequest();
      } else if (e.key === 'Tab') {
        // フォーカスをダイアログ内に留める（閉じるボタンとiframe）
        const items = [this.closeBtn, this.frame.querySelector('iframe'), this.fallbackLink].filter((x) => x && x.offsetParent !== null);
        const i = items.indexOf(document.activeElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); items[items.length - 1].focus(); }
        else if (!e.shiftKey && i === items.length - 1) { e.preventDefault(); items[0].focus(); }
      }
    });
    // 2D一覧から開いた場合のリサイズ（3D演出時は main.js 側で合わせる）
    window.addEventListener('resize', () => {
      if (this.isOpen && this.el.classList.contains('is-flat')) this.applyLayout();
    });
    // 背景（プレイヤー外）クリックでも閉じる
    this.backdrop.addEventListener('click', () => this.onCloseRequest && this.onCloseRequest());
  }

  get isOpen() {
    return this.el.classList.contains('is-open');
  }

  applyLayout() {
    const L = computePlayerLayout();
    Object.assign(this.frame.style, px(L.frame));
    Object.assign(this.desc.style, { left: `${L.desc.left}px`, top: `${L.desc.top}px`, width: `${L.desc.width}px` });
    this.el.classList.toggle('is-landscape-phone', L.landscapePhone);
    return L;
  }

  /**
   * 準備：文字を入れ、プレイヤーを裏で読み込み始める（まだ見せない）
   * flat=true は2D一覧などから開く場合（カメラ演出なし）
   */
  prepare(work, { flat = false } = {}) {
    this.destroyPlayer();
    this.session++;
    this.work = work;
    const cat = CATEGORIES[work.category] || { label: work.category, color: '#ffffff' };
    this.q('.ig-player__cat').textContent = work.subtitle ? `${cat.label}  /  ${work.subtitle}` : cat.label;
    this.el.style.setProperty('--ig-accent', cat.color);
    this.q('.ig-player__title').textContent = work.title;
    this.desc.textContent = work.description || '';
    this.desc.hidden = !work.description;
    if (work.youtubeId) this.fallbackLink.href = `https://www.youtube.com/watch?v=${encodeURIComponent(work.youtubeId)}`;
    this.el.classList.toggle('is-image', !!work.image);
    this.el.classList.remove('is-player-ready', 'is-player-error');
    this.el.classList.toggle('is-flat', flat);
    this.el.classList.add('is-open');
    this.el.setAttribute('aria-hidden', 'false');
    this.lastFocus = document.activeElement;
    const L = this.applyLayout();
    this.loadPlayer(work, this.session);
    return L;
  }

  async loadPlayer(work, session) {
    this.mount = document.createElement('div');
    this.mount.className = 'ig-player__mount';
    this.frame.prepend(this.mount);
    // 画像の作品：YouTubeは読み込まず、画像を全体が見えるように表示
    if (work.image) {
      const img = document.createElement('img');
      img.className = 'ig-player__image';
      img.alt = work.title;
      img.decoding = 'async';
      img.onload = () => session === this.session && this.el.classList.add('is-player-ready');
      img.onerror = () => session === this.session && this.el.classList.add('is-player-ready');
      img.src = work.image;
      this.mount.appendChild(img);
      return;
    }
    try {
      const YT = await loadYouTubeAPI();
      if (session !== this.session || !this.mount) return; // 読み込み中に閉じられた
      this.player = new YT.Player(this.mount, {
        host: CONFIG.youtube.host,
        videoId: work.youtubeId,
        width: '100%',
        height: '100%',
        playerVars: {
          playsinline: 1,
          rel: 0,
          modestbranding: 1,
          autoplay: 0,
          origin: location.origin,
        },
        events: {
          onReady: () => {
            if (session !== this.session) return;
            this.el.classList.add('is-player-ready');
            if (this.wantPlay) this.tryPlay();
          },
          onError: () => {
            if (session !== this.session) return;
            this.el.classList.add('is-player-error');
          },
        },
      });
    } catch (e) {
      if (session === this.session) this.el.classList.add('is-player-error');
    }
  }

  /** 演出完了後に表示 */
  reveal({ autoplay = false } = {}) {
    const gsap = window.gsap;
    const flat = this.el.classList.contains('is-flat');
    const tl = gsap.timeline();
    tl.to(this.backdrop, { opacity: 1, duration: flat ? 0.4 : 0.6, ease: 'power2.out' }, 0);
    tl.fromTo(this.frame, { opacity: 0, scale: flat ? 0.97 : 1 }, { opacity: 1, scale: 1, duration: flat ? 0.5 : 0.35, ease: 'power2.out' }, flat ? 0.1 : 0);
    tl.fromTo([this.head, this.closeBtn, this.desc], { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.6, ease: 'power3.out', stagger: 0.06 }, 0.12);
    this.closeBtn.focus({ preventScroll: true });
    this.wantPlay = autoplay;
    if (autoplay) this.tryPlay();
    return tl;
  }

  /** 再生を試みる（ブラウザに止められた場合はYouTubeの再生ボタンが表示されたまま） */
  tryPlay() {
    if (!this.player || typeof this.player.playVideo !== 'function') return;
    try {
      this.player.playVideo();
    } catch (e) { /* 自動再生制限 */ }
  }

  /** 閉じる：①停止・破棄 → ②非表示。Promiseで完了を返す */
  close() {
    const gsap = window.gsap;
    this.session++;
    this.wantPlay = false;
    this.destroyPlayer();
    return new Promise((resolve) => {
      gsap.to([this.head, this.closeBtn, this.desc, this.frame], { opacity: 0, duration: 0.25, ease: 'power2.in', overwrite: true });
      gsap.to(this.backdrop, {
        opacity: 0,
        duration: 0.35,
        ease: 'power2.in',
        overwrite: true,
        onComplete: () => {
          this.el.classList.remove('is-open', 'is-player-ready', 'is-player-error');
          this.el.setAttribute('aria-hidden', 'true');
          this.work = null;
          if (this.lastFocus && document.contains(this.lastFocus)) this.lastFocus.focus({ preventScroll: true });
          resolve();
        },
      });
    });
  }

  destroyPlayer() {
    if (this.player) {
      try { this.player.stopVideo(); } catch (e) { /* noop */ }
      try { this.player.destroy(); } catch (e) { /* noop */ }
      this.player = null;
    }
    // 残ったiframe/マウント要素も確実に取り除く
    this.frame.querySelectorAll('iframe, .ig-player__mount').forEach((n) => n.remove());
    if (this.mount) {
      this.mount.remove();
      this.mount = null;
    }
  }
}

function px(r) {
  return { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` };
}
