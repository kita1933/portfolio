import * as THREE from 'three';
import { WORKS, AMBIENT_SCREENS, CATEGORIES } from '../data/works.js';
import { CONFIG } from './config.js';
import { supportsWebGL, detectTier, forcedTier, isMobileLayout, prefersReducedMotion, FpsGovernor } from './quality.js';
import { Stage } from './Stage.js';
import { Monitor } from './Monitor.js';
import { desktopLayout, mobileSlot, mobileCameraDistance, desktopCameraZ } from './layout.js';
import { loadWorkTexture, createVideoSource } from './textures.js';
import { Interaction } from './Interaction.js';
import { CameraDirector } from './CameraDirector.js';
import { VideoOverlay } from './VideoOverlay.js';

const gsap = window.gsap;
const MOBILE_MONITOR_WIDTH = 2.4;
const HASH_PREFIX = '#works/';

/** 履歴操作（埋め込み表示などで禁止されている環境では何もしない＝閉じるボタンで閉じる） */
function safeHistory(method, ...args) {
  try { history[method](...args); return true; } catch (e) { return false; }
}

export function categoryOf(work) {
  return CATEGORIES[work && work.category] || { label: (work && work.category) || '', color: '#ffffff' };
}

export function sortedWorks() {
  return [...WORKS].filter((w) => w && w.id && (w.youtubeId || w.image)).sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
}

/**
 * IMMERSIVE VIDEO GALLERY 本体
 *   state: 'loading' → 'intro' → 'idle' ⇄ ('focusing' → 'focused' → 'returning')
 */
export class ImmersiveGallery {
  /**
   * @param root      ギャラリーのsection要素
   * @param scroller  ページをスクロールしている要素（既存サイトは <body>）
   */
  constructor(root, { scroller, overlay } = {}) {
    this.root = root;
    this.overlay = overlay || new VideoOverlay();
    this.overlay.onCloseRequest = () => this.requestClose();
    this.scroller = scroller || document.scrollingElement || document.documentElement;
    this.current = null;
    this.stageEl = root.querySelector('[data-ig-stage]');
    this.loaderEl = root.querySelector('[data-ig-loader]');
    this.works = sortedWorks();
    this.monitors = [];
    this.state = 'loading';
    this.reducedMotion = prefersReducedMotion();
    this.mode = isMobileLayout() ? 'mobile' : 'desktop';

    // カメラリグ：GSAPで補間する「基準の姿勢」＋視差・ドラッグ
    this.rig = { position: new THREE.Vector3(), target: new THREE.Vector3(), free: 1, scrollPush: 0 };
    this.parallax = { x: 0, y: 0, tx: 0, ty: 0 };
    this.drag = { x: 0, tx: 0 };
    this.carousel = { offset: 0, index: 0 };
    this.categoryOf = categoryOf;
  }

  async init() {
    // 履歴・スクロール固定は WebGL 非対応時（一覧から開く平面プレイヤー）でも使う
    this._bindScrollLock();
    this._bindHistory();
    if (!supportsWebGL()) return this._fallback();
    try {
      const tier = detectTier();
      this.stage = new Stage(this.stageEl, tier);
    } catch (e) {
      console.warn('[gallery] WebGL init failed', e);
      return this._fallback();
    }
    this.root.classList.add('is-webgl', `is-${this.mode}`);
    document.documentElement.classList.add('ig-webgl'); // 3D表示できるので下の作品一覧は隠す（css/gallery-site.css）
    this.stage.onResize = () => this.onResize();
    this.stage.onRunningChange = () => this.syncVideoPlayback();
    this.stage.updaters.add((t, dt) => this.update(t, dt));

    this.governor = new FpsGovernor(this.stage.tierName, (tier, fps) => {
      console.info(`[gallery] fps ${fps.toFixed(0)} → quality "${tier}"`);
      this.stage.setTier(tier);
      if (!CONFIG.quality[tier].previewVideo) this.monitors.forEach((m) => m.videoSource && m.videoSource.pause());
    });
    // ?quality=high などで画質を固定した場合は自動調整しない
    if (forcedTier()) this.governor.enabled = false;

    this.interaction = new Interaction(this);
    this.director = new CameraDirector(this);
    this._bindMobileUI();
    this._bindA11y();

    await this.buildMonitors();
    this.applyHomeCamera(true);
    this.hideLoader();
    this.stage.start();
    this._playIntroWhenVisible();
    return true;
  }

  /** WebGL非対応：3Dは出さず、作品一覧から平面プレイヤーで鑑賞する */
  _fallback() {
    this.root.classList.add('is-fallback');
    this.state = 'fallback';
    document.documentElement.classList.add('ig-list'); // 3Dの代わりに下の作品一覧を表示
    // ナビの「Portfolio」も一覧へ移動するように
    document.querySelectorAll('a[href="#portfolio"]').forEach((el) => el.setAttribute('href', '#portfolio-list'));
    this.hideLoader();
    this._openFromHash();
    return false;
  }

  /* ---------------------------------------------------------------- 構築 */

  async buildMonitors() {
    this.disposeMonitors();
    const tier = this.stage.tier;
    const mobile = this.mode === 'mobile';
    const items = [];

    if (mobile) {
      this.works.forEach((w) => items.push({ work: w, size: MOBILE_MONITOR_WIDTH }));
    } else {
      const works = this.works.slice(0, CONFIG.desktop.maxMonitors);
      works.forEach((w) => items.push({ work: w, position: w.position, size: w.size, rotation: w.rotation }));
      const fill = Math.max(0, CONFIG.desktop.minMonitors - works.length);
      AMBIENT_SCREENS.slice(0, tier.ambientScreens ? fill : Math.min(fill, 1)).forEach((a) =>
        items.push({ ambient: a, position: a.position, size: a.size }),
      );
    }

    const layout = mobile ? null : desktopLayout(items);
    const loads = [];
    items.forEach((it, i) => {
      const accent = it.work ? (CATEGORIES[it.work.category] || {}).color : '#8fa3b8';
      const m = new Monitor({
        work: it.work || null,
        ambient: it.ambient || null,
        width: it.size || 2.2,
        accent,
        index: i,
        hitScale: mobile ? 1.12 : 1.08, // スマホ：端に覗く隣の作品と当たり判定が重ならない範囲で拡大
      });
      if (layout) m.setBase(layout[i].position, layout[i].rotation);
      this.stage.scene.add(m.root);
      this.monitors.push(m);

      if (it.work) {
        loads.push(
          loadWorkTexture(it.work, this.stage.renderer, { small: mobile }).then(({ texture, uv }) => m.setTexture(texture, uv)),
        );
        if (it.work.preview && tier.previewVideo && !mobile) {
          m.setVideoSource(createVideoSource(it.work.preview, null, this.stage.renderer));
        }
      } else if (it.ambient && it.ambient.kind === 'video') {
        const src = createVideoSource(it.ambient.src, it.ambient.poster, this.stage.renderer);
        m.setVideoSource(src);
        loads.push(src.loaded);
        if (!tier.previewVideo) src.video.preload = 'none';
      }
    });

    let done = 0;
    const bar = this.loaderEl && this.loaderEl.querySelector('i');
    const tracked = loads.map((p) =>
      Promise.resolve(p).catch(() => {}).finally(() => {
        done++;
        if (bar) bar.style.transform = `scaleX(${done / loads.length})`;
      }),
    );
    // 遅いネットワークでも演出を待たせすぎない（最大6秒）
    await Promise.race([Promise.all(tracked), new Promise((r) => setTimeout(r, 6000))]);
    if (mobile) {
      this.carousel.index = THREE.MathUtils.clamp(this.carousel.index, 0, this.works.length - 1);
      this.layoutCarousel(this.carousel.index, true);
      this.updateMobileUI();
    }
    this.syncVideoPlayback();
  }

  disposeMonitors() {
    this.monitors.forEach((m) => {
      this.stage.scene.remove(m.root);
      m.dispose();
    });
    this.monitors = [];
  }

  get workMonitors() {
    return this.monitors.filter((m) => m.interactive);
  }

  /* ---------------------------------------------------------- カメラ基準 */

  /** 通常時（何も選択していない時）のカメラ姿勢 */
  homePose() {
    const cam = this.stage.camera;
    if (this.mode === 'mobile') {
      const dist = mobileCameraDistance(cam, MOBILE_MONITOR_WIDTH);
      const y = cam.aspect > 1.2 ? 0.05 : 0.25; // 横向き：下の操作UIと重ならないよう少し上に見せる
      return { position: new THREE.Vector3(0, y, dist), target: new THREE.Vector3(0, y, 0) };
    }
    const [px, py, pz] = CONFIG.camera.desktopPosition;
    const [tx, ty, tz] = CONFIG.camera.desktopTarget;
    const z = desktopCameraZ(cam, pz);
    return { position: new THREE.Vector3(px, py, z), target: new THREE.Vector3(tx, ty, tz) };
  }

  applyHomeCamera() {
    const home = this.homePose();
    this.rig.position.copy(home.position);
    this.rig.target.copy(home.target);
  }

  /* ---------------------------------------------------------------- 演出 */

  hideLoader() {
    if (!this.loaderEl) return;
    this.loaderEl.classList.add('is-done');
    setTimeout(() => this.loaderEl && this.loaderEl.remove(), 1200);
  }

  /**
   * ギャラリーがページの途中にある場合、画面に入ってからオープニング演出を始める
   * （共有リンク #works/<id> で開いた時はすぐに開始）
   */
  _playIntroWhenVisible() {
    if (location.hash.startsWith(HASH_PREFIX) || !('IntersectionObserver' in window)) {
      this.playIntro();
      return;
    }
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      this.playIntro();
    }, { threshold: 0.35 });
    io.observe(this.root);
  }

  playIntro() {
    this.state = 'intro';
    const home = this.homePose();
    const dur = this.reducedMotion ? 0.01 : CONFIG.timing.intro;
    const start = home.position.clone().add(new THREE.Vector3(0, 1.2, this.mode === 'mobile' ? 4 : 9));
    this.rig.position.copy(start);
    this.rig.target.copy(home.target).add(new THREE.Vector3(0, 0.6, 0));

    const tl = gsap.timeline({
      onComplete: () => {
        this.state = 'idle';
        this.root.classList.add('is-ready');
        if (this.onReady) this.onReady();
        if (this._checkModeChange()) return;
        this._openFromHash();
      },
    });
    tl.to(this.rig.position, { x: home.position.x, y: home.position.y, z: home.position.z, duration: dur, ease: 'power3.out' }, 0);
    tl.to(this.rig.target, { x: home.target.x, y: home.target.y, z: home.target.z, duration: dur, ease: 'power3.out' }, 0);

    // 手前の主役から順に電源が入る
    const order = [...this.monitors].sort((a, b) => b.root.position.z - a.root.position.z);
    order.forEach((m, i) => {
      tl.to(m.state, { reveal: 1, duration: this.reducedMotion ? 0.01 : 0.9, ease: 'power2.inOut' }, this.reducedMotion ? 0 : 0.25 + i * 0.09);
    });
    this.introBrand(tl, dur);
    this.introTimeline = tl;
  }

  /** オープニング：タイトルを中央に大きく表示 → モニターが点くと左下へ小さく退く */
  introBrand(tl, dur) {
    const brand = this.root.querySelector('.ig-brand');
    if (!brand) return;
    const r = brand.getBoundingClientRect();
    const box = this.root.getBoundingClientRect();
    const scale = Math.min(2.6, (box.width * 0.8) / r.width);
    const dx = box.left + box.width / 2 - (r.left + (r.width * scale) / 2);
    const dy = box.top + box.height / 2 + (r.height * scale) / 2 - r.bottom;
    gsap.set(brand, { x: dx, y: dy, scale, opacity: 0 });
    if (this.reducedMotion) {
      gsap.set(brand, { x: 0, y: 0, scale: 1, opacity: 1 });
      return;
    }
    tl.to(brand, { opacity: 1, duration: 0.9, ease: 'power2.out' }, 0.1);
    tl.to(brand, { x: 0, y: 0, scale: 1, duration: 1.4, ease: 'power3.inOut' }, dur * 0.45);
  }

  /* ------------------------------------------------------- スマホ配置 */

  layoutCarousel(offset, immediate = false) {
    this.carousel.offset = offset;
    this.workMonitors.forEach((m, i) => {
      const slot = mobileSlot(i, offset, MOBILE_MONITOR_WIDTH, this.stage.camera.aspect > 1.2 ? 1.3 : 1.08);
      m.root.position.copy(slot.position);
      m.baseRotation.copy(slot.rotation);
      m.carouselOpacity = slot.visible ? slot.opacity : 0;
      if (immediate || this.state === 'idle' || this.state === 'intro' || this.state === 'loading') m.state.opacity = m.carouselOpacity;
    });
  }

  carouselTo(i) {
    const n = this.workMonitors.length;
    i = THREE.MathUtils.clamp(Math.round(i), 0, n - 1);
    this.carousel.index = i;
    gsap.to(this.carousel, {
      offset: i,
      duration: this.reducedMotion ? 0.2 : CONFIG.timing.carousel,
      ease: 'power3.out',
      overwrite: true,
      onUpdate: () => this.layoutCarousel(this.carousel.offset),
    });
    this.updateMobileUI();
  }

  _bindMobileUI() {
    const ui = this.root.querySelector('[data-ig-mobile-ui]');
    if (!ui) return;
    this.mobileUI = {
      cat: ui.querySelector('.ig-caption__cat'),
      title: ui.querySelector('.ig-caption__title'),
      prev: ui.querySelector('[data-ig-prev]'),
      next: ui.querySelector('[data-ig-next]'),
      dots: ui.querySelector('.ig-dots'),
      caption: ui.querySelector('.ig-caption'),
      tap: ui.querySelector('.ig-caption__tap'),
    };
    this.mobileUI.prev.addEventListener('click', () => this.state === 'idle' && this.carouselTo(this.carousel.index - 1));
    this.mobileUI.next.addEventListener('click', () => this.state === 'idle' && this.carouselTo(this.carousel.index + 1));
    this.mobileUI.caption.addEventListener('click', () => {
      const w = this.works[this.carousel.index];
      if (w && this.state === 'idle') this.open(w);
    });
  }

  updateMobileUI() {
    const ui = this.mobileUI;
    if (!ui) return;
    const i = this.carousel.index;
    const w = this.works[i];
    if (!w) return;
    const cat = categoryOf(w);
    ui.cat.textContent = w.subtitle ? `${cat.label}  /  ${w.subtitle}` : cat.label;
    ui.cat.style.color = cat.color;
    ui.title.textContent = w.title;
    if (ui.tap) ui.tap.textContent = w.image ? 'TAP TO VIEW' : 'TAP TO PLAY';
    ui.prev.disabled = i <= 0;
    ui.next.disabled = i >= this.works.length - 1;
    if (ui.dots.children.length !== this.works.length) {
      ui.dots.innerHTML = this.works.map(() => '<span></span>').join('');
    }
    [...ui.dots.children].forEach((d, k) => d.classList.toggle('is-active', k === i));
  }

  /** キーボード操作用：画面外に置いたボタン（フォーカスで該当モニターが光る） */
  _bindA11y() {
    const list = this.root.querySelector('[data-ig-a11y]');
    if (!list) return;
    list.innerHTML = '';
    this.works.forEach((w, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = `${categoryOf(w).label}：${w.title} を再生`;
      b.addEventListener('focus', () => {
        if (this.state !== 'idle') return;
        if (this.mode === 'mobile') this.carouselTo(i);
        else this.interaction.focusLock = this.monitorFor(w);
      });
      b.addEventListener('blur', () => {
        this.interaction.focusLock = null;
        if (this.mode !== 'mobile') this.interaction.setHover(null);
      });
      b.addEventListener('click', () => this.open(w));
      list.appendChild(b);
    });
    this.root.addEventListener('keydown', (e) => {
      if (this.mode !== 'mobile' || this.state !== 'idle' || this.current) return;
      if (e.key === 'ArrowRight') this.carouselTo(this.carousel.index + 1);
      if (e.key === 'ArrowLeft') this.carouselTo(this.carousel.index - 1);
    });
  }

  monitorFor(work) {
    return this.workMonitors.find((m) => m.work.id === work.id) || null;
  }

  /* ------------------------------------------------- 選択・接近・復帰 */

  /**
   * 作品を選択：①正面を向く ②周囲が暗くなる ③カメラが映画的に接近（約1.35秒）
   * 最終フレームでモニター画面がプレイヤー枠（playerLayout.js）とぴったり重なる。
   */
  open(work, { from = 'gallery', fromHistory = false } = {}) {
    if (!work || this.current) return;
    const use3D = from === 'gallery' && !!this.stage;
    if (use3D && this.state !== 'idle') return;
    const monitor = use3D ? this.monitorFor(work) : null;
    if (use3D && !monitor) return;
    if (!fromHistory) safeHistory('pushState', { igWork: work.id, igFrom: from }, '', HASH_PREFIX + encodeURIComponent(work.id));
    const autoplay = this.mode === 'mobile' ? CONFIG.youtube.tryPlayAfterFocus.mobile : CONFIG.youtube.tryPlayAfterFocus.desktop;

    // 作品一覧（WORK）から／WebGL非対応：カメラ演出なしでプレイヤーだけを開く
    if (!monitor) {
      this.current = { work, monitor: null, flat: true };
      this.lockScroll(true);
      document.documentElement.classList.add('ig-focus');
      this.overlay.prepare(work, { flat: true });
      this.overlay.reveal({ autoplay });
      this.syncVideoPlayback();
      return;
    }

    this.current = { work, monitor };
    this.state = 'focusing';
    this.lockScroll(true);
    this.root.classList.add('is-focused');
    document.documentElement.classList.add('ig-focus');
    this.interaction.setHover(null);
    this.interaction.focusLock = null;

    // スマホ：カルーセルの中央に合わせてから接近
    if (this.mode === 'mobile') {
      const i = this.workMonitors.indexOf(monitor);
      if (i !== this.carousel.index || Math.abs(this.carousel.offset - i) > 0.001) {
        gsap.killTweensOf(this.carousel);
        this.carousel.index = i;
        this.layoutCarousel(i, true);
        this.updateMobileUI();
      }
    }

    const canvasTop = this.scrollGalleryIntoView();
    // プレイヤーを裏で準備（演出中にYouTubeの読み込みを進める。まだ見せない）
    const L = this.overlay.prepare(work);
    this.stage.fpsOverride = 0;
    this.director.focus(monitor, this.toCanvasRect(L.frame, canvasTop)).eventCallback('onComplete', () => {
      if (!this.current || this.current.monitor !== monitor) return;
      this.state = 'focused';
      this.overlay.reveal({ autoplay }); // 演出完了後にプレイヤーを表示
      this.stage.fpsOverride = 30; // 鑑賞中は背景の描画を間引く
      this.syncVideoPlayback();
      this.root.dispatchEvent(new CustomEvent('ig:focused', { detail: { work } }));
    });
    this.root.dispatchEvent(new CustomEvent('ig:select', { detail: { work } }));
  }

  /** 閉じるボタン・Esc・背景クリック：履歴を1つ戻す（→ popstate で close） */
  requestClose() {
    if (history.state && history.state.igWork) history.back();
    else this.close();
  }

  /**
   * 閉じる：①動画を停止・破棄 → ②プレイヤーを非表示 → ③カメラが元の位置へ
   *         → ④周囲が元の明るさへ → ⑤再び選択可能に
   */
  async close() {
    const cur = this.current;
    if (!cur) return;
    if (cur.flat) {
      this.current = null;
      await this.overlay.close();
      document.documentElement.classList.remove('ig-focus');
      this.lockScroll(false);
      this.syncVideoPlayback();
      if (this.stage) this._checkModeChange();
      return;
    }
    if (this.state !== 'focusing' && this.state !== 'focused') return;
    this.current = null;
    this.state = 'returning';
    this.stage.fpsOverride = 0;
    await this.overlay.close(); // ①②
    this.root.classList.remove('is-focused');
    document.documentElement.classList.remove('ig-focus');
    this.director.unfocus(cur.monitor, this.homePose()).eventCallback('onComplete', () => { // ③④
      this.state = 'idle'; // ⑤
      this.lockScroll(false);
      this._checkModeChange(); // 鑑賞中に画面回転した場合
      if (this.governor) this.governor.reset(this.stage.time);
      this.syncVideoPlayback();
    });
  }

  /** ブラウザの戻る／進む */
  _bindHistory() {
    window.addEventListener('popstate', (e) => {
      const id = e.state && e.state.igWork;
      if (id) {
        const work = this.works.find((w) => w.id === id);
        if (work && !this.current) this.open(work, { from: e.state.igFrom || 'gallery', fromHistory: true });
      } else if (this.current) {
        this.close();
      }
    });
  }

  /** URLが #works/<id> の場合はその作品を開く（共有リンク） */
  _openFromHash() {
    if (this._hashHandled) return;
    this._hashHandled = true;
    if (!location.hash.startsWith(HASH_PREFIX)) return;
    const work = this.works.find((w) => w.id === decodeURIComponent(location.hash.slice(HASH_PREFIX.length)));
    if (!work) return;
    // 「戻る」でサイト外へ出ないよう、ハッシュなしの履歴を1つ挟む
    safeHistory('replaceState', null, '', location.pathname + location.search);
    safeHistory('pushState', { igWork: work.id, igFrom: 'gallery' }, '', HASH_PREFIX + encodeURIComponent(work.id));
    this.open(work, { fromHistory: true });
  }

  /** 演出中・鑑賞中はページのスクロールを止める（overflowを変えるとレイアウトがずれるのでイベントで止める） */
  _bindScrollLock() {
    const block = (e) => {
      if (!this.scrollLocked) return;
      if (e.type === 'keydown') {
        if (!['PageUp', 'PageDown', 'Home', 'End', ' ', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
        if (e.target && e.target.closest && e.target.closest('button, a, iframe')) return;
      }
      e.preventDefault();
    };
    window.addEventListener('wheel', block, { passive: false });
    window.addEventListener('touchmove', block, { passive: false });
    window.addEventListener('keydown', block);
    // 動画（iframe）の上でのホイール等は親ページのイベントを経由せずにスクロールが伝わるため、
    // 固定中に位置が動いたら即座に元へ戻す
    const restore = () => {
      if (this.scrollLocked && this._lockTop != null && Math.abs(this.scroller.scrollTop - this._lockTop) > 0.5) {
        this.scroller.scrollTop = this._lockTop;
      }
    };
    const target = this.scroller === document.scrollingElement || this.scroller === document.documentElement ? window : this.scroller;
    target.addEventListener('scroll', restore, { passive: true });
  }

  lockScroll(v) {
    this.scrollLocked = v;
    this._lockTop = v ? this.scroller.scrollTop : null;
  }

  /** ギャラリーが画面にぴったり収まる位置までスクロールし、その時のキャンバス上端を返す */
  scrollGalleryIntoView() {
    const sc = this.scroller;
    const current = sc.scrollTop;
    const docTop = this.root.getBoundingClientRect().top + current;
    const targetY = Math.max(0, docTop);
    if (Math.abs(current - targetY) > 1) {
      const proxy = { y: current };
      gsap.to(proxy, {
        y: targetY,
        duration: Math.min(CONFIG.timing.focus * 0.8, 0.9),
        ease: 'power2.inOut',
        onUpdate: () => { sc.scrollTop = proxy.y; this._lockTop = proxy.y; },
      });
    }
    return docTop - targetY;
  }

  toCanvasRect(frame, canvasTop) {
    const r = this.stage.renderer.domElement.getBoundingClientRect();
    return { left: frame.left - r.left, top: frame.top - canvasTop, width: frame.width, height: frame.height };
  }

  /* -------------------------------------------------------- 毎フレーム */

  update(time, dt) {
    if (this.governor && this.state === 'idle') this.governor.sample(dt, time);

    // 視差（マウス）とドラッグをなめらかに追従
    const k = 1 - Math.pow(0.0025, dt || 0);
    this.parallax.x += (this.parallax.tx - this.parallax.x) * k;
    this.parallax.y += (this.parallax.ty - this.parallax.y) * k;
    this.drag.x += (this.drag.tx - this.drag.x) * k;

    const cam = this.stage.camera;
    const f = this.rig.free;
    const px = (this.parallax.x * CONFIG.camera.parallax.x + this.drag.x) * f;
    const py = this.parallax.y * CONFIG.camera.parallax.y * f;
    cam.position.set(this.rig.position.x + px, this.rig.position.y + py, this.rig.position.z + this.rig.scrollPush);
    cam.lookAt(this.rig.target.x + px * 0.35 + this.drag.x * 0.65 * f, this.rig.target.y + py * 0.3, this.rig.target.z);

    this.interaction.update();
    this.monitors.forEach((m) => m.update(time));
  }

  /** PC⇔スマホ表示の切替が必要なら組み直す（待機中のみ。演出中は終わってから） */
  _checkModeChange() {
    const nextMode = isMobileLayout() ? 'mobile' : 'desktop';
    if (nextMode === this.mode || this.state !== 'idle' || this.current) return false;
    this.root.classList.replace(`is-${this.mode}`, `is-${nextMode}`);
    this.mode = nextMode;
    this.drag.x = this.drag.tx = 0;
    this.interaction.setHover(null);
    this.state = 'loading';
    this.buildMonitors().then(() => {
      this.monitors.forEach((m) => (m.state.reveal = 1));
      this.applyHomeCamera();
      this.state = 'idle';
      this._openFromHash();
    });
    return true;
  }

  onResize() {
    if (this._checkModeChange()) return;
    // オープニング中に画面回転でPC⇔スマホが変わった：演出を完了させてから組み直す
    if (this.state === 'intro' && this.introTimeline && (isMobileLayout() ? 'mobile' : 'desktop') !== this.mode) {
      this.introTimeline.progress(1);
      return;
    }
    if (this.mode === 'mobile' && this.workMonitors) this.layoutCarousel(this.carousel.offset, this.state === 'idle');
    if (this.state === 'idle') this.applyHomeCamera();
    // 鑑賞中のリサイズ・画面回転：プレイヤー枠に合わせ直す
    if (this.current && this.state === 'focused') {
      const top = this.stage.renderer.domElement.getBoundingClientRect().top;
      const L = this.overlay.applyLayout();
      this.director.reframe(this.current.monitor, this.toCanvasRect(L.frame, top));
    }
  }

  /** 映像テクスチャは「見えている・選択中でない」時だけ再生 */
  syncVideoPlayback() {
    const allow = this.stage && this.stage.running && this.stage.tier.previewVideo && !this.current;
    this.monitors.forEach((m) => {
      if (!m.videoSource) return;
      if (allow && m.state.opacity > 0.05) m.videoSource.play();
      else m.videoSource.pause();
    });
  }
}
