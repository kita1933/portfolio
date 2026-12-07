# 作品の追加・変更ガイド

編集するのは **`js/data/works.js` だけ** です。HTMLやプログラムの変更は不要で、
3Dギャラリー（PC・スマホ）と、その下の Portfolio 一覧の両方に自動で反映されます。
GitHub に push すれば、GitHub Pages のサイトにそのまま反映されます。

## 作品を追加する

`WORKS` の中の `{ ... },` を1つコピーして、値を書き換えます。

```js
{
  id: 'jisseki-05',                   // 英数字とハイフン（共有URL #works/jisseki-05 にも使われます）
  title: '実績⑤',
  subtitle: 'Promotion Movie (フル3DCG)', // 補足表記（一覧では「実績⑤ Promotion Movie (フル3DCG)」と表示）
  category: 'PRODUCT',                // PRODUCT / INDUSTRIAL / MOTION / VFX / WEB EXPERIENCE
  youtubeId: 'xxxxxxxxxxx',           // https://www.youtube.com/watch?v=【ここ】
  thumbnail: '',                      // 空欄なら YouTube のサムネイルを自動使用
  description: '',                    // 動画の下に表示する説明（任意）
  order: 7,                           // 表示順（小さいほど先）
  // ↓ PCでの3D配置（省略すると空いている場所に自動配置）
  position: { x: 7.5, y: -2.8, z: -4.0 },
  size: 2.0,
},
```

- 画像の作品 … `youtubeId` の代わりに `image: 'images/keyvisual/xxx.jpg'` を指定します。3Dギャラリーにだけ表示され、クリックで画像を大きく表示します。
- 作品を削除する … その `{ ... },` を消すだけです。
- `featured: true` … 主役作品の目印です（配置は `position` で手前・中央付近にしてください）。
- `preview: 'assets/video/xxx.mp4'` … 短い無音ループ映像をモニターに表示します（PCの高画質時のみ）。
- 表記の注意：`'` で囲んだ文字の中に `'` を入れる場合は `\'` と書きます。

## カテゴリーの色・名前を変える

`works.js` 上部の `CATEGORIES` で変更できます（`color` はホバー時の表示色）。

## PCでの配置の目安

```
        y +3.5
          ↑
 x -9 ←  画面  → x +9        z：+2（手前・大きく見える）〜 -10（奥・小さく見える）
          ↓
        y -3.5
```

- 主役は `z: 0〜2`、`size: 2.6〜3.4`
- 奥の作品は `z: -3〜-6`、`size: 1.6〜2.4`
- 作品が少ない間は、空間演出用のモニター（`AMBIENT_SCREENS`、GLSLの抽象映像）が自動で空間を埋めます。
  作品が増えると自動的に減ります（合計12台が目安、最大15台）。

## スマホでの表示

配置は自動です（`order` 順のカルーセル）。`position` / `size` はスマホでは使われません。

## サムネイルを自サーバーに置く（推奨）

YouTubeのサムネイルは自動で使えますが、自サーバーに置くと表示が確実・軽量になります。

```bash
node tools/make-thumbs.mjs
```

表示された `thumbnail: 'assets/thumbs/<id>.webp'` を works.js に設定します（Node.js 18+ と ffmpeg が必要）。
手作業の場合は 960×540 程度の WebP/JPEG を `assets/thumbs/` に置いてパスを指定してください。

## 演出の調整

`js/gallery/config.js` で変更できます。

| 項目 | 内容 |
|---|---|
| `timing.focus` | 接近演出の時間（秒）。既定 1.35 |
| `timing.unfocus` | 戻る演出の時間（秒） |
| `timing.intro` | ページを開いた時の演出の時間（秒） |
| `monitor.dimLevel` | 選択時の周囲の暗さ（0〜1） |
| `monitor.hoverLift` | ホバー時に手前へ浮く量 |
| `mobile.widthRatio` | スマホで中央モニターが画面幅に占める割合 |
| `quality.*` | 画質プリセット（解像度上限・粒子数など） |
| `youtube.tryPlayAfterFocus` | 演出後に自動で再生を試みるか（PC/スマホ別） |

URLに `?quality=low` / `?quality=high` を付けると画質を固定して確認できます。

## ローカルでの確認方法

ES Modules を使っているため、HTMLファイルを直接開く（file://）と3Dギャラリーが動きません。
フォルダ内で簡易サーバーを起動して確認してください。

```bash
python3 -m http.server 8000
```

→ ブラウザで http://localhost:8000/ を開く

## ファイル構成

```
index.html                  サイト本体（ヘッダー → 3Dギャラリー → Portfolio一覧 → お問い合わせ）
css/styles.css              既存のスタイル（変更なし）
css/gallery.css             ギャラリー・プレイヤーのスタイル（.ig- 接頭辞）
css/gallery-site.css        このサイトへの組み込み用の調整（styles.css との競合の打ち消し・一覧カード）
scripts/script.js           既存のスクリプト（変更なし）
js/data/works.js            ★作品データ
js/gallery/
  app.js                    起動・スクロール連携・WebGL非対応時の切替
  main.js                   全体制御（状態管理・選択・閉じる・履歴）
  config.js                 演出時間・画質・レイアウトの設定値
  quality.js                端末判定・FPS監視による自動画質調整
  Stage.js                  描画ループ・カメラ・背景
  Monitor.js / shaders.js   モニター1台 / GLSL
  textures.js / layout.js   サムネイル読込 / PC・スマホの配置
  Interaction.js            ホバー・クリック・タップ・スワイプ
  CameraDirector.js         カメラの接近・復帰演出
  VideoOverlay.js           YouTubeプレイヤー
  playerLayout.js           プレイヤー枠の位置計算（3D演出の着地点と共通）
  WorksIndex.js             Portfolio のカード一覧
js/vendor/                  three.js（使用機能のみの軽量版）/ GSAP + ScrollTrigger
tools/                      make-thumbs.mjs / build-vendor.mjs
docs/                       WORKS_GUIDE.md / CHANGELOG.md
```
