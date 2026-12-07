import * as THREE from 'three';
import { CONFIG } from './config.js';

const gsap = window.gsap;

/**
 * シネマティックなカメラ演出（GSAP）
 *
 * 接近の最終フレームで「選択モニターの画面」が「HTMLのYouTubeプレイヤー枠」と
 * ぴったり同じ位置・大きさになるよう、カメラ位置を逆算する。
 * → 3Dの画面がそのまま動画プレイヤーに置き換わるような継ぎ目のない演出になる。
 */
export class CameraDirector {
  constructor(gallery) {
    this.g = gallery;
    this.timeline = null;
  }

  /**
   * 選択モニターの画面が rect（キャンバス内のpx座標）に一致するカメラ姿勢
   */
  framingPose(monitor, rect) {
    const cam = this.g.stage.camera;
    const W = this.g.stage.width;
    const H = this.g.stage.height;
    const tan = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));

    // 画面の中心（浮遊・回転が0の状態＝正面を向いた状態）
    const center = monitor.root.position.clone();
    center.z += CONFIG.monitor.depth / 2;

    const dist = (monitor.height / 2 / tan) * (H / rect.height);
    const worldPerPx = (2 * dist * tan) / H;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const camX = center.x - (cx - W / 2) * worldPerPx;
    const camY = center.y + (cy - H / 2) * worldPerPx;
    return {
      position: new THREE.Vector3(camX, camY, center.z + dist),
      target: new THREE.Vector3(camX, camY, center.z),
    };
  }

  /** 選択時の演出：正面を向く → 周囲が暗くなる → カメラがゆっくり接近 */
  focus(monitor, rect) {
    this.kill();
    const g = this.g;
    const reduced = g.reducedMotion;
    const T = reduced ? 0.35 : CONFIG.timing.focus;
    const end = this.framingPose(monitor, rect);
    const startPos = g.rig.position.clone();
    const startTarget = g.rig.target.clone();

    // 現在の視差・ドラッグ分も含めた「見えている位置」から滑らかに始める
    const f = g.rig.free;
    startPos.x += (g.parallax.x * CONFIG.camera.parallax.x + g.drag.x) * f;
    startPos.y += g.parallax.y * CONFIG.camera.parallax.y * f;
    startTarget.x += g.drag.x * f;
    g.rig.position.copy(startPos);
    g.rig.target.copy(startTarget);
    g.rig.free = 0;
    g.drag.x = g.drag.tx = 0;

    // ゆるやかな弧を描くための制御点（少し上・少し手前を通る）
    const ctrl = startPos.clone().lerp(end.position, 0.5);
    ctrl.y += reduced ? 0 : 0.35;
    ctrl.z += reduced ? 0 : 0.8;

    const prog = { p: 0, t: 0 };
    const tl = gsap.timeline();

    // 1) 選択モニターが正面を向き、浮遊を止める
    tl.to(monitor.state, { faceFront: 1, focus: 1, hover: 0, lift: 0, duration: T * 0.85, ease: 'power2.inOut' }, 0);

    // 2) 周囲のモニターを暗く。カメラと画面の間に入るものは消す
    g.monitors.forEach((m) => {
      if (m === monitor) return;
      const inFront = m.root.position.z > monitor.root.position.z - 0.05;
      tl.to(m.state, {
        dim: CONFIG.monitor.dimLevel,
        opacity: inFront ? 0 : Math.min(m.state.opacity, 1),
        hover: 0,
        lift: 0,
        duration: T * 0.8,
        ease: 'power2.out',
      }, 0);
    });

    // 3) カメラ接近（視線を先に向け、追ってドリーインする）
    tl.to(prog, {
      t: 1,
      duration: T * 0.85,
      ease: 'power3.inOut',
      onUpdate: () => g.rig.target.lerpVectors(startTarget, end.target, prog.t),
    }, 0);
    tl.to(prog, {
      p: 1,
      duration: T,
      ease: 'power3.inOut',
      onUpdate: () => quadBezier(startPos, ctrl, end.position, prog.p, g.rig.position),
    }, 0.04);

    // 背景の粒子も控えめに
    if (g.stage.particles) tl.to(g.stage.particles.material.uniforms.uOpacity, { value: 0.25, duration: T }, 0);

    this.timeline = tl;
    return tl;
  }

  /** 選択中に画面サイズが変わったら即座に合わせ直す */
  reframe(monitor, rect) {
    const end = this.framingPose(monitor, rect);
    this.g.rig.position.copy(end.position);
    this.g.rig.target.copy(end.target);
  }

  /** 元の位置へ戻る：カメラが戻る → 周囲が元の明るさに戻る */
  unfocus(monitor, home) {
    this.kill();
    const g = this.g;
    const T = g.reducedMotion ? 0.35 : CONFIG.timing.unfocus;
    const startPos = g.rig.position.clone();
    const startTarget = g.rig.target.clone();
    const ctrl = startPos.clone().lerp(home.position, 0.5);
    ctrl.z += g.reducedMotion ? 0 : 0.6;
    const prog = { p: 0 };

    const tl = gsap.timeline();
    tl.to(prog, {
      p: 1,
      duration: T,
      ease: 'power3.inOut',
      onUpdate: () => {
        quadBezier(startPos, ctrl, home.position, prog.p, g.rig.position);
        g.rig.target.lerpVectors(startTarget, home.target, prog.p);
      },
    }, 0);
    tl.to(g.rig, { free: 1, duration: T * 0.6, ease: 'power2.inOut' }, T * 0.4);
    if (monitor) tl.to(monitor.state, { faceFront: 0, focus: 0, duration: T, ease: 'power2.inOut' }, 0);
    g.monitors.forEach((m) => {
      const opacity = g.mode === 'mobile' ? (m.carouselOpacity ?? 1) : 1;
      tl.to(m.state, { dim: 1, opacity, duration: T * 0.75, ease: 'power2.inOut' }, T * 0.3);
    });
    if (g.stage.particles) tl.to(g.stage.particles.material.uniforms.uOpacity, { value: 0.75, duration: T }, 0);
    this.timeline = tl;
    return tl;
  }

  kill() {
    if (this.timeline) this.timeline.kill();
    this.timeline = null;
  }
}

function quadBezier(a, b, c, t, out) {
  const u = 1 - t;
  out.set(
    u * u * a.x + 2 * u * t * b.x + t * t * c.x,
    u * u * a.y + 2 * u * t * b.y + t * t * c.y,
    u * u * a.z + 2 * u * t * b.z + t * t * c.z,
  );
  return out;
}
