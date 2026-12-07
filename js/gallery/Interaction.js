import * as THREE from 'three';
import { CONFIG } from './config.js';

/**
 * 入力処理
 *  PC   : ホバー（浮き上がり・発光・作品名）／クリックで選択／ドラッグで左右を見渡す／マウス位置で視差
 *  スマホ: 横スワイプでカルーセル移動／タップで選択（中央以外のタップはまず中央へ寄せる＝誤操作防止）
 *  ※ 縦方向のスクロールはページに任せる（touch-action: pan-y）
 */
export class Interaction {
  constructor(gallery) {
    this.g = gallery;
    this.canvas = gallery.stage.renderer.domElement;
    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2(9, 9);
    this.hovered = null;
    this.pointer = null; // 押下中のポインタ情報
    this.needsPick = false;

    this.tooltip = gallery.root.querySelector('[data-ig-tooltip]');
    this.tooltipCat = this.tooltip && this.tooltip.querySelector('.ig-tooltip__cat');
    this.tooltipTitle = this.tooltip && this.tooltip.querySelector('.ig-tooltip__title');

    this._onMove = this._onMove.bind(this);
    this._onDown = this._onDown.bind(this);
    this._onUp = this._onUp.bind(this);
    this._onCancel = this._onCancel.bind(this);
    this._onLeave = this._onLeave.bind(this);

    this.canvas.addEventListener('pointermove', this._onMove);
    this.canvas.addEventListener('pointerdown', this._onDown);
    window.addEventListener('pointerup', this._onUp);
    this.canvas.addEventListener('pointercancel', this._onCancel);
    this.canvas.addEventListener('pointerleave', this._onLeave);
  }

  get enabled() {
    return this.g.state === 'idle' && !this.g.current; // 一覧から開いた平面プレイヤー表示中も無効
  }

  _setNdc(e) {
    const r = this.canvas.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  pick() {
    this.raycaster.setFromCamera(this.ndc, this.g.stage.camera);
    const targets = this.g.workMonitors.filter((m) => m.root.visible && m.state.opacity > 0.3).map((m) => m.hit);
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    return hit ? hit.object.userData.monitor : null;
  }

  /* ------------------------------------------------------------ pointer */

  _onMove(e) {
    this._setNdc(e);
    const p = this.pointer;
    const mobile = this.g.mode === 'mobile';

    if (e.pointerType === 'mouse' && !mobile) {
      // 視差
      this.g.parallax.tx = this.ndc.x;
      this.g.parallax.ty = this.ndc.y;
      this.needsPick = true;
    }

    if (!p || p.id !== e.pointerId) return;
    const dx = e.clientX - p.x0;
    const dy = e.clientY - p.y0;
    if (!p.moved && Math.hypot(dx, dy) > (e.pointerType === 'mouse' ? 6 : 10)) {
      p.moved = true;
      if (mobile && Math.abs(dy) > Math.abs(dx)) {
        p.ignore = true; // 縦スクロールの意図
      }
    }
    if (!p.moved || p.ignore || !this.enabled) return;

    if (mobile) {
      // 指に追従してカルーセルを動かす
      const w = this.canvas.clientWidth * 0.62;
      const next = THREE.MathUtils.clamp(p.offset0 - dx / w, -0.35, this.g.workMonitors.length - 0.65);
      this.g.layoutCarousel(next);
      p.vx = (e.clientX - p.lastX) / Math.max(1, e.timeStamp - p.lastT);
      p.lastX = e.clientX;
      p.lastT = e.timeStamp;
    } else if (e.pointerType === 'mouse') {
      // ドラッグで左右に見渡す
      this.g.root.classList.add('is-dragging');
      const range = CONFIG.camera.dragRange;
      const worldPerPx = (range * 2.2) / this.canvas.clientWidth;
      this.g.drag.tx = THREE.MathUtils.clamp(p.drag0 - dx * worldPerPx, -range, range);
    }
  }

  _onDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    this._setNdc(e);
    this.pointer = {
      id: e.pointerId,
      type: e.pointerType,
      x0: e.clientX,
      y0: e.clientY,
      t0: e.timeStamp,
      lastX: e.clientX,
      lastT: e.timeStamp,
      vx: 0,
      moved: false,
      ignore: false,
      offset0: this.g.carousel.offset,
      drag0: this.g.drag.tx,
    };
  }

  _onUp(e) {
    const p = this.pointer;
    if (!p || p.id !== e.pointerId) return;
    this.pointer = null;
    this.g.root.classList.remove('is-dragging');
    if (!this.enabled) return;
    const mobile = this.g.mode === 'mobile';

    if (p.moved) {
      if (mobile && !p.ignore) {
        // 速度も考慮して最寄りの作品へスナップ
        const fling = THREE.MathUtils.clamp(-p.vx * 0.9, -1, 1);
        const start = Math.round(p.offset0);
        // 1回のスワイプで進むのは1作品まで（勢いで飛ばしすぎない）
        const target = THREE.MathUtils.clamp(Math.round(this.g.carousel.offset + fling * 0.6), start - 1, start + 1);
        this.g.carouselTo(target);
      }
      return;
    }

    // タップ / クリック
    if (e.target !== this.canvas) return;
    if (e.timeStamp - p.t0 > 700) return; // 長押しは無視
    this._setNdc(e);
    const m = this.pick();
    if (!m) return;
    if (mobile) {
      const i = this.g.workMonitors.indexOf(m);
      if (i !== this.g.carousel.index) {
        this.g.carouselTo(i); // まず中央へ（誤操作防止）
        return;
      }
    }
    this.setHover(null);
    this.g.open(m.work, { from: 'gallery' });
  }

  _onCancel() {
    const p = this.pointer;
    this.pointer = null;
    this.g.root.classList.remove('is-dragging');
    if (p && p.moved && !p.ignore && this.g.mode === 'mobile' && this.enabled) this.g.carouselTo(Math.round(this.g.carousel.offset));
  }

  _onLeave(e) {
    if (e.pointerType !== 'mouse') return;
    this.g.parallax.tx = 0;
    this.g.parallax.ty = 0;
    this.ndc.set(9, 9);
    this.setHover(null);
  }

  /* -------------------------------------------------------------- hover */

  setHover(m) {
    if (this.hovered === m) return;
    const gsap = window.gsap;
    const d = CONFIG.timing.hover;
    if (this.hovered) {
      gsap.to(this.hovered.state, { hover: 0, lift: 0, duration: d * 1.3, ease: 'power3.out', overwrite: 'auto' });
    }
    this.hovered = m;
    this.g.root.classList.toggle('is-hovering', !!m);
    if (m) {
      gsap.to(m.state, { hover: 1, lift: CONFIG.monitor.hoverLift, duration: d, ease: 'power3.out', overwrite: 'auto' });
      if (this.tooltip) {
        const cat = this.g.categoryOf(m.work);
        this.tooltipCat.textContent = m.work.subtitle ? `${cat.label}  /  ${m.work.subtitle}` : cat.label;
        this.tooltip.style.setProperty('--ig-accent', cat.color);
        this.tooltipTitle.textContent = m.work.title;
      }
    }
    if (this.tooltip) this.tooltip.classList.toggle('is-visible', !!m);
  }

  /** 毎フレーム：ホバー判定（マウス移動時のみ）とツールチップ追従 */
  update() {
    if (this.g.mode === 'mobile') return;
    if (!this.enabled) {
      if (this.hovered) this.setHover(null);
      return;
    }
    // キーボードでフォーカス中の作品はマウス判定より優先
    if (this.focusLock) {
      if (this.hovered !== this.focusLock) this.setHover(this.focusLock);
    } else {
    // 浮遊でモニターが動くので、マウスが止まっていても時々判定する
    this._frame = (this._frame || 0) + 1;
    if (this.needsPick || this._frame % 6 === 0) {
      this.needsPick = false;
      if (!this.pointer || !this.pointer.moved) this.setHover(this.pick());
    }
    }
    if (this.hovered && this.tooltip) {
      const m = this.hovered;
      const v = new THREE.Vector3(-m.width / 2, m.height / 2 + CONFIG.monitor.bezel, CONFIG.monitor.depth);
      m.liftGroup.localToWorld(v);
      v.project(this.g.stage.camera);
      const x = (v.x * 0.5 + 0.5) * this.canvas.clientWidth;
      const y = (-v.y * 0.5 + 0.5) * this.canvas.clientHeight;
      this.tooltip.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    }
  }
}
