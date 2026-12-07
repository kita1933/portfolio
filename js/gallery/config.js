/**
 * ギャラリー全体の調整値。演出の速さや画質はここで変更できます。
 */
export const CONFIG = {
  /** スマホ／PCの切替幅（px）。これ以下 or 縦長タッチ端末はスマホレイアウト */
  mobileBreakpoint: 768,

  colors: {
    background: 0x050506,
    fog: 0x050506,
    frame: 0x0d0e10,
    glow: 0xdfe8f5,
  },

  camera: {
    fov: 38,
    /** PC：初期カメラ位置と注視点 */
    desktopPosition: [0, 0.15, 13.5],
    desktopTarget: [0, 0.1, -1.5],
    /** マウスによる視差の量（ワールド単位） */
    parallax: { x: 0.7, y: 0.35 },
    /** ドラッグで左右に見渡せる範囲（ワールド単位） */
    dragRange: 3.2,
  },

  /** シネマティック演出の時間（秒） */
  timing: {
    intro: 2.6,
    focus: 1.35,
    unfocus: 1.15,
    hover: 0.45,
    carousel: 0.75,
  },

  monitor: {
    aspect: 16 / 9,
    bezel: 0.045,
    depth: 0.07,
    hoverLift: 0.38,
    /** 選択時に周囲のモニターを暗くする度合い（0〜1、小さいほど暗い） */
    dimLevel: 0.07,
    floatAmplitude: 0.09,
    floatRotation: 0.025,
  },

  desktop: {
    /** 作品＋演出用モニターの合計がこの台数になるまで演出用モニターで埋める */
    minMonitors: 12,
    maxMonitors: 15,
  },

  mobile: {
    /** スマホで同時に描画するモニター数（中央±2 = 5台） */
    visibleRange: 2,
    /** 中央モニターの横幅（画面幅に対する割合） */
    widthRatio: 0.74,
    /** 中央モニターの高さの上限（画面高さに対する割合。横向きスマホで大きくなりすぎない） */
    maxHeightRatio: 0.46,
    /** タッチ端末で短辺がこれ以下ならスマホ表示（横持ちスマホ） */
    shortSide: 500,
  },

  /** 画質プリセット（quality.js が端末に応じて選択し、重ければ自動で下げる） */
  quality: {
    high: { dpr: 2, particles: 1400, antialias: true, envMap: true, previewVideo: true, ambientScreens: true, fpsCap: 0 },
    medium: { dpr: 1.5, particles: 700, antialias: true, envMap: true, previewVideo: true, ambientScreens: true, fpsCap: 0 },
    low: { dpr: 1.25, particles: 260, antialias: false, envMap: false, previewVideo: false, ambientScreens: false, fpsCap: 30 },
  },

  youtube: {
    /** プライバシー強化モード（Cookieを抑制） */
    host: 'https://www.youtube-nocookie.com',
    /** 演出完了後に再生を試みる（ブロックされたらYouTubeの再生ボタンが表示される） */
    tryPlayAfterFocus: { desktop: true, mobile: false },
    apiTimeoutMs: 9000,
  },
};
