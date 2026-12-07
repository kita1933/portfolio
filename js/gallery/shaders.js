/**
 * GLSL シェーダー集
 *  - screen   : モニター画面（サムネイル / 映像 / 生成映像、電源ONの演出、ホバー、減光）
 *  - glow     : モニター背面の柔らかな発光（加算合成）
 *  - particles: 空間に漂う微細な粒子
 *  - backdrop : 背景の奥行きを出すグラデーション
 */

const NOISE = /* glsl */ `
  float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p){
    vec2 i = floor(p), f = fract(p);
    float a = hash(i), b = hash(i + vec2(1.0, 0.0)), c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
  }
  float fbm(vec2 p){
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
    return v;
  }
`;

export const screenVertex = /* glsl */ `
  #include <fog_pars_vertex>
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

export const screenFragment = /* glsl */ `
  #include <fog_pars_fragment>
  uniform sampler2D uMap;
  uniform float uMode;        // 0: テクスチャ, 1: 生成映像
  uniform vec2 uUvScale;
  uniform vec2 uUvOffset;
  uniform float uBrightness;
  uniform float uHover;
  uniform float uFocus;
  uniform float uOpacity;
  uniform float uReveal;
  uniform float uTime;
  uniform float uSeed;
  uniform float uAspect;
  uniform vec3 uAccent;
  varying vec2 vUv;
  ${NOISE}

  vec3 generative(vec2 uv) {
    vec2 p = vec2(uv.x * uAspect, uv.y) * 1.6 + vec2(uSeed * 7.13, uSeed * 3.71);
    float t = uTime * 0.035;
    float n = fbm(p + vec2(t, -t * 0.6) + fbm(p * 1.7 - t) * 0.6);
    float bands = abs(fract(n * 7.0) - 0.5);
    float line = smoothstep(0.07, 0.0, bands);
    vec3 base = mix(vec3(0.0015, 0.0017, 0.002), vec3(0.008, 0.009, 0.011), uv.y);
    vec3 col = base + uAccent * uAccent * line * 0.12 * (0.4 + n);
    float sweep = smoothstep(0.012, 0.0, abs(fract(uv.y - uTime * 0.04 + uSeed * 0.31) - 0.5));
    col += uAccent * uAccent * sweep * 0.03;
    return col;
  }

  void main() {
    vec2 uv = vUv;
    vec3 col;
    if (uMode < 0.5) {
      vec2 tuv = uv * uUvScale + uUvOffset;
      vec2 c = uUvOffset + uUvScale * 0.5;
      tuv = (tuv - c) * (1.0 - 0.035 * uHover) + c;   // ホバーでわずかにズーム
      col = texture2D(uMap, tuv).rgb;
    } else {
      col = generative(uv);
    }

    // 画面の質感：わずかな走査線と周辺減光（選択中は弱める）
    float scan = 0.965 + 0.035 * sin(uv.y * 900.0 + uTime * 3.0);
    col *= mix(1.0, scan, 0.55 * (1.0 - uFocus));
    float vig = smoothstep(1.05, 0.25, length((uv - 0.5) * vec2(1.0, 0.8)) * 1.35);
    col *= mix(1.0, mix(0.72, 1.0, vig), 1.0 - uFocus);

    // ホバー時の斜めのハイライト（ガラスの反射）
    float sheen = smoothstep(0.18, 0.0, abs(uv.x + uv.y * 0.6 - 0.15 - uHover * 1.2)) * uHover * (1.0 - uHover) * 1.6;
    col += vec3(sheen) * 0.18;

    col *= uBrightness * (1.0 + 0.22 * uHover);

    // 電源ON演出：中央の横線 → 縦に開く
    float rx = clamp(uReveal * 2.0, 0.0, 1.0);
    float ry = clamp(uReveal * 2.0 - 1.0, 0.0, 1.0);
    float mx = smoothstep(rx + 0.002, rx - 0.002, abs(uv.x - 0.5) * 2.0);
    float my = smoothstep(max(ry, 0.006) + 0.004, max(ry, 0.006) - 0.004, abs(uv.y - 0.5) * 2.0);
    float mask = mx * my;
    col += vec3(0.85, 0.9, 1.0) * (1.0 - ry) * mask * step(0.001, uReveal);

    gl_FragColor = vec4(col * mask, uOpacity);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

export const glowVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const glowFragment = /* glsl */ `
  uniform vec2 uSize;        // モニター寸法
  uniform vec2 uPlaneSize;   // 発光プレーン寸法
  uniform vec3 uColor;
  uniform float uIntensity;
  varying vec2 vUv;
  float sdRoundRect(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  }
  void main() {
    vec2 p = (vUv - 0.5) * uPlaneSize;
    float d = max(sdRoundRect(p, uSize * 0.5, 0.06), 0.0);
    float g = exp(-d * 3.2) * 0.75 + exp(-d * 12.0) * 0.5;
    g *= smoothstep(0.5, 0.35, max(abs(vUv.x - 0.5), abs(vUv.y - 0.5)));
    gl_FragColor = vec4(uColor * g * uIntensity, 1.0);
  }
`;

export const particleVertex = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uSize;
  uniform vec3 uBounds;
  attribute float aScale;
  attribute float aPhase;
  varying float vAlpha;
  void main() {
    vec3 p = position;
    p.y = mod(p.y + uTime * (0.05 + aScale * 0.06) + uBounds.y, uBounds.y * 2.0) - uBounds.y;
    p.x += sin(uTime * 0.12 + aPhase * 6.28) * 0.25;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * aScale * uPixelRatio * (12.0 / -mv.z);
    float twinkle = 0.55 + 0.45 * sin(uTime * (0.6 + aPhase) + aPhase * 30.0);
    float edge = smoothstep(uBounds.y, uBounds.y * 0.7, abs(p.y));
    vAlpha = twinkle * edge * smoothstep(40.0, 6.0, -mv.z);
  }
`;

export const particleFragment = /* glsl */ `
  uniform float uOpacity;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.0, d);
    gl_FragColor = vec4(vec3(0.82, 0.88, 1.0), a * a * vAlpha * uOpacity);
  }
`;

export const backdropFragment = /* glsl */ `
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv - vec2(0.5, 0.55);
    float d = length(p * vec2(1.0, 1.6));
    vec3 col = mix(vec3(0.010, 0.011, 0.013), vec3(0.0), smoothstep(0.0, 0.6, d));
    // 遠くの水平線にごく薄い光の帯
    col += vec3(0.006, 0.007, 0.009) * smoothstep(0.08, 0.0, abs(vUv.y - 0.42)) * smoothstep(0.5, 0.1, abs(vUv.x - 0.5));
    gl_FragColor = vec4(col * uOpacity, 1.0);
    #include <colorspace_fragment>
  }
`;
