import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three';
import { CONFIG } from './config.js';
import { screenVertex, screenFragment, glowVertex, glowFragment } from './shaders.js';

const _black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
_black.needsUpdate = true;

/**
 * モニター1台。
 *   root       … レイアウトが位置・回転を決める
 *   floatGroup … ゆっくりした浮遊（上下・回転）
 *   liftGroup  … ホバー時に手前へ浮き上がる
 */
export class Monitor {
  constructor({ work = null, ambient = null, width, accent = '#ffffff', index = 0, hitScale = 1.12 }) {
    this.work = work;
    this.ambient = ambient;
    this.interactive = !!work;
    this.index = index;
    this.width = width;
    this.height = width / CONFIG.monitor.aspect;
    this.accent = new THREE.Color(accent);
    this.phase = Math.random() * Math.PI * 2;
    this.speed = 0.35 + Math.random() * 0.25;
    this.baseBrightness = work ? 1.0 : 0.5;
    this.videoSource = null;

    /** GSAPで補間する状態値 */
    this.state = { hover: 0, dim: 1, opacity: 1, reveal: 0, lift: 0, focus: 0, faceFront: 0 };
    this.baseRotation = new THREE.Euler();

    this.root = new THREE.Group();
    this.floatGroup = new THREE.Group();
    this.liftGroup = new THREE.Group();
    this.root.add(this.floatGroup);
    this.floatGroup.add(this.liftGroup);

    const { bezel, depth } = CONFIG.monitor;
    const w = this.width, h = this.height;

    // フレーム（金属質の薄い筐体）
    this.frameMaterial = new THREE.MeshStandardMaterial({
      color: CONFIG.colors.frame,
      metalness: 0.85,
      roughness: 0.3,
      envMapIntensity: 0.9,
      transparent: true,
    });
    this.frame = new THREE.Mesh(new RoundedBoxGeometry(w + bezel * 2, h + bezel * 2, depth, 3, Math.min(0.04, depth * 0.5)), this.frameMaterial);
    this.liftGroup.add(this.frame);

    // 画面（GLSL）
    this.screenMaterial = new THREE.ShaderMaterial({
      vertexShader: screenVertex,
      fragmentShader: screenFragment,
      fog: true,
      transparent: true,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uMap: { value: null },
          uMode: { value: ambient && ambient.kind === 'generative' ? 1 : 0 },
          uUvScale: { value: new THREE.Vector2(1, 1) },
          uUvOffset: { value: new THREE.Vector2(0, 0) },
          uBrightness: { value: this.baseBrightness },
          uHover: { value: 0 },
          uFocus: { value: 0 },
          uOpacity: { value: 1 },
          uReveal: { value: 0 },
          uTime: { value: 0 },
          uSeed: { value: ambient ? ambient.seed || 0 : index },
          uAspect: { value: CONFIG.monitor.aspect },
          uAccent: { value: this.accent.clone() },
        },
      ]),
    });
    this.screenMaterial.uniforms.uMap.value = _black;
    this.screen = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this.screenMaterial);
    this.screen.position.z = depth / 2 + 0.0015;
    this.liftGroup.add(this.screen);

    // 背面の発光
    const gw = w * 1.9, gh = h * 2.3;
    this.glowMaterial = new THREE.ShaderMaterial({
      vertexShader: glowVertex,
      fragmentShader: glowFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uSize: { value: new THREE.Vector2(w, h) },
        uPlaneSize: { value: new THREE.Vector2(gw, gh) },
        uColor: { value: new THREE.Color(CONFIG.colors.glow).lerp(this.accent, 0.35) },
        uIntensity: { value: 0.3 },
      },
    });
    this.glow = new THREE.Mesh(new THREE.PlaneGeometry(gw, gh), this.glowMaterial);
    this.glow.position.z = -depth / 2 - 0.03;
    this.glow.renderOrder = -1;
    this.liftGroup.add(this.glow);

    // 当たり判定（見えない板。スマホでは大きめにしてタップしやすく）
    this.hitMaterial = new THREE.MeshBasicMaterial({ visible: false });
    this.hit = new THREE.Mesh(new THREE.PlaneGeometry(w * hitScale, h * hitScale), this.hitMaterial);
    this.hit.position.z = depth / 2 + 0.01;
    this.hit.userData.monitor = this;
    this.liftGroup.add(this.hit);
  }

  setHitScale(s) {
    this.hit.scale.set(s / 1.12, s / 1.12, 1);
  }

  /** レイアウトからの基準位置・回転 */
  setBase(position, rotation) {
    this.root.position.copy(position);
    this.baseRotation.copy(rotation);
  }

  setTexture(texture, uv) {
    const u = this.screenMaterial.uniforms;
    u.uMap.value = texture;
    u.uMode.value = 0;
    if (uv) {
      u.uUvScale.value.copy(uv.scale);
      u.uUvOffset.value.copy(uv.offset);
    }
  }

  setVideoSource(source) {
    this.videoSource = source;
    source.loaded.then((poster) => {
      if (poster && !source.ready) this.setTexture(poster);
    });
  }

  update(time) {
    const s = this.state;
    const still = 1 - Math.max(s.focus, s.faceFront);

    // 浮遊
    const t = time * this.speed + this.phase;
    this.floatGroup.position.y = Math.sin(t) * CONFIG.monitor.floatAmplitude * still;
    this.floatGroup.position.x = Math.sin(t * 0.6 + 1.3) * CONFIG.monitor.floatAmplitude * 0.35 * still;
    this.floatGroup.rotation.x = Math.sin(t * 0.8 + 0.7) * CONFIG.monitor.floatRotation * still;
    this.floatGroup.rotation.y = Math.sin(t * 0.5 + 2.1) * CONFIG.monitor.floatRotation * 1.6 * still;

    // 選択時は正面を向く
    const f = 1 - s.faceFront;
    this.root.rotation.set(this.baseRotation.x * f, this.baseRotation.y * f, this.baseRotation.z * f);
    this.liftGroup.position.z = s.lift;

    // 映像ソースが再生できたらテクスチャを差し替え
    if (this.videoSource && this.videoSource.ready && this.screenMaterial.uniforms.uMap.value !== this.videoSource.texture) {
      this.setTexture(this.videoSource.texture);
    }

    const u = this.screenMaterial.uniforms;
    u.uTime.value = time;
    u.uHover.value = s.hover;
    u.uFocus.value = s.focus;
    u.uReveal.value = s.reveal;
    u.uOpacity.value = s.opacity;
    u.uBrightness.value = this.baseBrightness * s.dim;
    this.frameMaterial.opacity = s.opacity;
    this.glowMaterial.uniforms.uIntensity.value = (0.28 + s.hover * 0.75 - s.focus * 0.12) * s.dim * s.opacity * Math.min(1, s.reveal * 1.5);

    const visible = s.opacity > 0.01;
    this.root.visible = visible;
  }

  dispose() {
    this.frame.geometry.dispose();
    this.screen.geometry.dispose();
    this.glow.geometry.dispose();
    this.hit.geometry.dispose();
    this.frameMaterial.dispose();
    this.screenMaterial.dispose();
    this.glowMaterial.dispose();
    this.hitMaterial.dispose();
    const map = this.screenMaterial.uniforms.uMap.value;
    if (map && map !== _black && (!this.videoSource || map !== this.videoSource.texture)) map.dispose();
    if (this.videoSource) this.videoSource.dispose();
  }
}
