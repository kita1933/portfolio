/**
 * ============================================================
 *  作品データ（ここだけ編集すれば作品の追加・変更ができます）
 * ============================================================
 *
 *  1作品 = 1つの { ... } ブロック。コピーして値を書き換えるだけで追加できます。
 *
 *  id          : 作品ID（英数字とハイフン。URLの #works/<id> にも使われます）
 *  title       : 作品名
 *  subtitle    : 補足（Promotion Movie (3DCG×実写) などの表記。一覧では「title subtitle」の形で表示）
 *  category    : 'PRODUCT' | 'INDUSTRIAL' | 'MOTION' | 'VFX' | 'WEB EXPERIENCE'
 *  youtubeId   : YouTube動画ID（https://www.youtube.com/watch?v=【ここ】）
 *  image       : 動画ではなく画像の作品の場合、画像のパス（youtubeId の代わりに指定）。
 *                クリックすると画像を大きく表示します。3Dギャラリーにだけ表示し、Portfolio一覧には出しません
 *  thumbnail   : サムネイル画像のパス（任意）。
 *                空欄なら YouTube のサムネイルを自動使用し、
 *                取得できない場合はタイトル入りのカードを自動生成します。
 *  preview     : 短いプレビュー映像（任意・mp4・音声なし推奨）。PCの高画質時だけモニター上でループ再生
 *  description : 作品説明（動画の下に表示。任意）
 *  order       : 表示順序（小さいほど優先。スマホの並び順・一覧の順番）
 *  featured    : true にすると主役扱い（PCでは手前中央付近に置く）
 *
 *  ── PCの3D配置（任意。省略すると空いている場所へ自動配置） ──
 *  position    : { x: 左右, y: 上下, z: 奥行き（マイナスほど奥） }
 *                目安：x -9〜9 / y -3.5〜3.5 / z 2〜-9
 *  size        : モニターの横幅（目安 1.4〜3.6。16:9で高さは自動）
 *  rotation    : { x, y } わずかな傾き（ラジアン。省略時は中心へ自然に向く）
 */

export const CATEGORIES = {
  PRODUCT: { label: 'PRODUCT', ja: '商品3DCG・商品映像', color: '#e2cfae' },
  INDUSTRIAL: { label: 'INDUSTRIAL', ja: '機械・工業製品', color: '#a9b8c9' },
  MOTION: { label: 'MOTION', ja: 'モーショングラフィックス', color: '#c4b5fd' },
  VFX: { label: 'VFX', ja: '映像・合成', color: '#86e0d4' },
  'WEB EXPERIENCE': { label: 'WEB EXPERIENCE', ja: 'WebGL・インタラクティブ', color: '#93c5fd' },
};

export const WORKS = [
  {
    id: 'jisseki-01',
    title: '実績①',
    subtitle: 'Promotion　Movie (3DCG×実写)',
    category: 'VFX', // カテゴリーは仮の割り当てです
    youtubeId: 'TMN2WLaqLc4',
    thumbnail: '',
    description: '',
    order: 1,
    featured: true,
    position: { x: -0.9, y: 0.25, z: 1.6 },
    size: 3.4,
  },
  {
    id: 'jisseki-02',
    title: '実績②',
    subtitle: 'Promotion　Movie (フル3DCG)',
    category: 'PRODUCT', // カテゴリーは仮の割り当てです
    youtubeId: 'KKDlxYkKEl8',
    thumbnail: '',
    description: '',
    order: 2,
    position: { x: 3.7, y: -1.05, z: 0.5 },
    size: 2.6,
  },
  {
    id: 'jisseki-03',
    title: '実績③',
    subtitle: 'Promotion　Movie (実写合成)',
    category: 'VFX', // カテゴリーは仮の割り当てです
    youtubeId: 'W19idit0zQA',
    thumbnail: '',
    description: '',
    order: 3,
    position: { x: -5.0, y: -1.35, z: -0.6 },
    size: 2.4,
  },
  {
    id: 'jisseki-04',
    title: '実績④',
    subtitle: '製品説明動画 (フル3DCG)',
    category: 'PRODUCT', // カテゴリーは仮の割り当てです
    youtubeId: 'daLG9kNarWc',
    thumbnail: '',
    description: '',
    order: 4,
    position: { x: 6.1, y: 2.25, z: -2.6 },
    size: 2.3,
  },
  {
    id: 'sample-01',
    title: 'SAMPLE①',
    subtitle: '[フル3DCGアニメーション]',
    category: 'MOTION', // カテゴリーは仮の割り当てです
    youtubeId: 'PBUUKlk6Lpg',
    thumbnail: '',
    description: '',
    order: 5,
    position: { x: -6.6, y: 2.35, z: -3.2 },
    size: 2.1,
  },
  {
    id: 'sample-02',
    title: 'SAMPLE②',
    subtitle: '[ロゴ3DCGアニメーション]',
    category: 'MOTION', // カテゴリーは仮の割り当てです
    youtubeId: '2cL6waVVyow',
    thumbnail: '',
    description: '',
    order: 6,
    position: { x: 1.9, y: 3.25, z: -4.2 },
    size: 2.2,
  },
  // ── キービジュアル（画像作品・3Dギャラリーのみ） ──
  {
    id: 'keyvisual-01',
    title: 'キービジュアル SAMPLE①',
    subtitle: '',
    category: 'PRODUCT', // カテゴリーは仮の割り当てです
    image: 'images/keyvisual/sannpue-no7.jpg',
    description: '',
    order: 7,
    position: { x: -10.2, y: 0.0, z: -6.5 },
    size: 2.4,
  },
  {
    id: 'keyvisual-02',
    title: 'キービジュアル SAMPLE②',
    subtitle: '',
    category: 'PRODUCT', // カテゴリーは仮の割り当てです
    image: 'images/keyvisual/sannpue-no5.jpg',
    description: '',
    order: 8,
    position: { x: -2.2, y: 4.6, z: -8.0 },
    size: 3.8,
  },
  {
    id: 'keyvisual-03',
    title: 'キービジュアル SAMPLE③',
    subtitle: '',
    category: 'PRODUCT', // カテゴリーは仮の割り当てです
    image: 'images/keyvisual/sannpue-no6.jpg',
    description: '',
    order: 9,
    position: { x: 9.2, y: -1.9, z: -5.2 },
    size: 2.0,
  },
];

/**
 * 空間演出用モニター（クリック不可・作品ではない装飾）
 * PCで作品数が少ないときに空間を埋めます（config.js の desktop.minMonitors 台まで）。
 * 作品が増えると自動的に減ります。
 *   kind: 'generative' … GLSLで生成した抽象映像
 *   kind: 'video'      … ループ映像（例：{ kind: 'video', src: 'assets/video/xxx.mp4', poster: '...' }）
 */
export const AMBIENT_SCREENS = [
  { kind: 'generative', seed: 3, position: { x: -2.6, y: -3.7, z: -3.0 }, size: 1.5 },
  { kind: 'generative', seed: 4, position: { x: 11.5, y: 5.2, z: -10.0 }, size: 2.8 },
  { kind: 'generative', seed: 5, position: { x: 5.6, y: -4.6, z: -7.4 }, size: 1.8 },
  { kind: 'generative', seed: 6, position: { x: -9.0, y: 6.2, z: -10.0 }, size: 2.6 },
  { kind: 'generative', seed: 7, position: { x: 6.8, y: 5.0, z: -11.5 }, size: 2.2 },
  { kind: 'generative', seed: 8, position: { x: 0.2, y: -5.2, z: -10.5 }, size: 2.4 },
];
