/**
 * エントリーポイント
 *  - [data-immersive-gallery] … 3Dギャラリー（ファーストビュー。旧Hero）
 *  - [data-works-index]       … WORK の作品一覧（サムネイル → 同じプレイヤーで再生）
 *
 * スクロールしている要素を自動判定する（body に overflow:auto があっても、html が overflow:visible なら
 * CSSの仕様で window 側に引き継がれるため、通常は window（document.scrollingElement）がスクロールする）。
 */
import { ImmersiveGallery } from './main.js';
import { VideoOverlay } from './VideoOverlay.js';
import { renderWorksIndex } from './WorksIndex.js';

const gsap = window.gsap;
const root = document.querySelector('[data-immersive-gallery]');
const indexEl = document.querySelector('[data-works-index]');

/** 実際にスクロールしている要素（body がスクロールしていれば body） */
function detectScroller() {
  const b = document.body;
  const bodyOv = getComputedStyle(b).overflowY;
  const htmlOv = getComputedStyle(document.documentElement).overflowY;
  const bodyScrolls = htmlOv !== 'visible' && (bodyOv === 'auto' || bodyOv === 'scroll');
  return bodyScrolls ? b : (document.scrollingElement || document.documentElement);
}

const scroller = detectScroller();
const overlay = new VideoOverlay();
const gallery = root ? new ImmersiveGallery(root, { scroller, overlay }) : null;
window.__gallery = gallery; // デバッグ用

/* WORK 一覧：クリックでカメラ演出なしのプレイヤーを開く（WebGL非対応でも動作） */
if (gallery) renderWorksIndex(indexEl, (work) => gallery.open(work, { from: 'index' }));

if (gallery) {
  // WebGL非対応時は既存の背景動画Heroを表示
  const fallbackVideo = root.querySelector('[data-ig-fallback-video]');
  const startFallbackVideo = () => {
    if (!fallbackVideo) return;
    const source = fallbackVideo.querySelector('source[data-src]');
    if (source && !source.getAttribute('src')) {
      source.src = source.dataset.src;
      fallbackVideo.load();
    }
    const p = fallbackVideo.play();
    if (p && p.catch) p.catch(() => {});
  };

  gallery.init().then((ok) => {
    if (!ok) startFallbackVideo();
    else bindScroll();
  }).catch((e) => {
    console.error('[gallery]', e);
    root.classList.add('is-fallback');
    document.documentElement.classList.remove('ig-webgl');
    document.documentElement.classList.add('ig-list');
    startFallbackVideo();
  });

  function bindScroll() {
    const ST = window.ScrollTrigger;
    if (!gsap || !ST) {
      // ScrollTrigger が読めない場合も、画面外では描画を止める
      const io = new IntersectionObserver(([e]) => gallery.stage.setInView(e.isIntersecting));
      io.observe(root);
      return;
    }
    gsap.registerPlugin(ST);
    const opts = scroller === document.body ? { scroller: document.body } : {};
    // 画面外では描画を止める（GPU負荷・電池の節約）
    ST.create({
      ...opts,
      trigger: root,
      start: 'top bottom',
      end: 'bottom top',
      onToggle: (self) => gallery.stage.setInView(self.isActive),
    });
    // 下へスクロールするとカメラがゆっくり後退（次のセクションへの余韻）
    ST.create({
      ...opts,
      trigger: root,
      start: 'top top',
      end: 'bottom top',
      scrub: 0.6,
      onUpdate: (self) => { gallery.rig.scrollPush = self.progress * 6; },
    });
  }
}
