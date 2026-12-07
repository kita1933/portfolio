import * as THREE from 'three';
import { RoomEnvironment } from 'three';
import { CONFIG } from './config.js';
import { particleVertex, particleFragment, glowVertex, backdropFragment } from './shaders.js';

/**
 * 描画基盤：renderer / scene / camera / 背景粒子 / 描画ループ。
 * - devicePixelRatio は画質プリセットで上限を設定
 * - タブ非表示・画面外では描画を完全停止
 * - 低画質時はFPSを30に制限して発熱・電池消費を抑える
 */
export class Stage {
  constructor(container, tierName) {
    this.container = container;
    this.tierName = tierName;
    this.tier = CONFIG.quality[tierName];
    this.updaters = new Set();
    this.running = false;
    this.inView = true;
    this.prevNow = 0;
    this.time = 0;
    this.lastRender = 0;
    this.needsRender = true;

    this.renderer = new THREE.WebGLRenderer({
      antialias: this.tier.antialias,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(CONFIG.colors.background, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.domElement.className = 'ig-canvas';
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(CONFIG.colors.background);
    this.scene.fog = new THREE.FogExp2(CONFIG.colors.fog, 0.032);

    this.camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, 1, 0.1, 80);
    this.camera.position.set(...CONFIG.camera.desktopPosition);

    this._setupEnvironment();
    this._setupBackdrop();
    this._setupParticles(this.tier.particles);

    this.resize = this.resize.bind(this);
    this._loop = this._loop.bind(this);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    document.addEventListener('visibilitychange', () => this._syncRunning());
    this.resize();
  }

  _setupEnvironment() {
    if (!this.tier.envMap) {
      this.scene.add(new THREE.HemisphereLight(0x8899aa, 0x050505, 0.9));
      return;
    }
    // 柔らかなスタジオ照明の映り込み（初回のみ生成）
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 0.32;
    const key = new THREE.DirectionalLight(0xdfe8ff, 0.6);
    key.position.set(-4, 6, 8);
    this.scene.add(key);
  }

  _setupBackdrop() {
    this.backdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(120, 60),
      new THREE.ShaderMaterial({
        vertexShader: glowVertex,
        fragmentShader: backdropFragment,
        uniforms: { uOpacity: { value: 1 } },
        depthWrite: false,
        fog: false,
      }),
    );
    this.backdrop.position.set(0, 2, -32);
    this.backdrop.renderOrder = -10;
    this.scene.add(this.backdrop);
  }

  _setupParticles(count) {
    if (this.particles) {
      this.scene.remove(this.particles);
      this.particles.geometry.dispose();
      this.particles.material.dispose();
      this.particles = null;
    }
    if (!count) return;
    const bounds = new THREE.Vector3(18, 9, 14);
    const pos = new Float32Array(count * 3);
    const scale = new Float32Array(count);
    const phase = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() * 2 - 1) * bounds.x;
      pos[i * 3 + 1] = (Math.random() * 2 - 1) * bounds.y;
      pos[i * 3 + 2] = -Math.random() * bounds.z * 2 + 6;
      scale[i] = 0.25 + Math.pow(Math.random(), 3) * 1.4;
      phase[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aScale', new THREE.BufferAttribute(scale, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    const mat = new THREE.ShaderMaterial({
      vertexShader: particleVertex,
      fragmentShader: particleFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: this.renderer.getPixelRatio() },
        uSize: { value: 5.5 },
        uBounds: { value: bounds },
        uOpacity: { value: 0.75 },
      },
    });
    this.particles = new THREE.Points(geo, mat);
    this.particles.frustumCulled = false;
    this.scene.add(this.particles);
  }

  /** 画質プリセットの変更（FPS低下時に自動で呼ばれる） */
  setTier(tierName) {
    this.tierName = tierName;
    this.tier = CONFIG.quality[tierName];
    this._setupParticles(this.tier.particles);
    this.resize();
  }

  resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, this.tier.dpr);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.particles) this.particles.material.uniforms.uPixelRatio.value = dpr;
    this.width = w;
    this.height = h;
    if (this.onResize) this.onResize(w, h);
    this.needsRender = true;
    if (!this.running) this.renderOnce();
  }

  /** ギャラリーが画面内にあるか（main.js から通知） */
  setInView(v) {
    this.inView = v;
    this._syncRunning();
  }

  start() {
    this.started = true;
    this._syncRunning();
  }

  _syncRunning() {
    const shouldRun = this.started && this.inView && !document.hidden;
    if (shouldRun && !this.running) {
      this.running = true;
      this.prevNow = 0; // 停止中の時間を飛ばす
      this.renderer.setAnimationLoop(this._loop);
    } else if (!shouldRun && this.running) {
      this.running = false;
      this.renderer.setAnimationLoop(null);
    }
    if (this.onRunningChange) this.onRunningChange(this.running);
  }

  _loop(now) {
    const cap = this.fpsOverride || this.tier.fpsCap;
    if (cap && now - this.lastRender < 1000 / cap - 2) return;
    this.lastRender = now;
    const dt = this.prevNow ? Math.min((now - this.prevNow) / 1000, 0.1) : 0;
    this.prevNow = now;
    this.time += dt;
    if (this.particles) this.particles.material.uniforms.uTime.value = this.time;
    this.updaters.forEach((fn) => fn(this.time, dt));
    this.renderer.render(this.scene, this.camera);
  }

  renderOnce() {
    this.updaters.forEach((fn) => fn(this.time, 0));
    this.renderer.render(this.scene, this.camera);
  }
}
