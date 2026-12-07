import { CONFIG } from './config.js';

/**
 * 動画プレイヤー枠・説明文の配置（px, ビューポート基準）
 * カメラ演出（CameraDirector）とプレイヤー（STEP 5）の両方がこの計算を使うことで、
 * 接近の最終フレームでモニター画面とプレイヤーがぴったり重なる。
 */
export function computePlayerLayout(vw = window.innerWidth, vh = window.innerHeight) {
  const aspect = 16 / 9;
  const mobile = vw <= CONFIG.mobileBreakpoint || (vw < 1024 && vh > vw);
  const landscapePhone = vh <= 500 && vw > vh;
  let width, height, left, top;

  if (landscapePhone) {
    // 横向きスマホ：動画を最大化（左右に閉じるボタン用の余白）
    height = vh - 24;
    width = Math.min(vw - 140, height * aspect);
    height = width / aspect;
    left = (vw - width) / 2;
    top = (vh - height) / 2;
  } else if (mobile) {
    // 縦向きスマホ：画面幅いっぱい
    width = vw;
    height = width / aspect;
    left = 0;
    top = Math.max(118, vh * 0.44 - height / 2);
  } else {
    // PC：上にタイトル、下に説明文の余白
    const headH = 116, footH = 110;
    const availH = vh - headH - footH;
    width = Math.min(vw * 0.8, availH * aspect, 1680);
    height = width / aspect;
    left = (vw - width) / 2;
    top = Math.max(headH, (vh - height) / 2 - 12);
  }
  return {
    frame: { left, top, width, height },
    desc: { left: mobile ? 20 : left, top: top + height + (mobile ? 20 : 26), width: mobile ? vw - 40 : Math.min(width, 760) },
    landscapePhone,
    mobile,
  };
}
