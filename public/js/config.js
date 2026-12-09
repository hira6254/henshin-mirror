/**
 * Configuration, realistic hair curves (8 colors), realistic contact lens palettes (12 colors x 2 finishes),
 * men's & long hairstyle anchors (8 styles), and same-origin MediaPipe paths.
 */

export const MEDIAPIPE_PATHS = {
  bundleUrl: '../vendor/mediapipe/vision_bundle.mjs',
  wasmBasePath: './vendor/mediapipe/wasm',
  faceLandmarkerModel: './vendor/mediapipe/models/face_landmarker.task',
  hairSegmenterModel: './vendor/mediapipe/models/hair_segmenter.tflite',
};

export const HAIR_CANONICAL = {
  width: 720,
  height: 1080,
  cx: 360,
  hairlineY: 216,
  eyeY: 300,
  chinY: 426,
  faceW: 198,
};

export const HAIRSTYLES = [
  {
    id: 'none',
    label: 'そのまま',
    rubyHtml: 'そのまま',
    category: 'base',
    hasBangs: false,
    backUrl: null,
    frontUrl: null,
    scaleBias: 1.0,
    yOffsetBias: 0,
  },
  {
    id: 'mash',
    label: 'マッシュ',
    rubyHtml: 'マッシュ',
    category: 'mens',
    hasBangs: true,
    backUrl: './assets/hair/mash-back.png?v=2',
    frontUrl: './assets/hair/mash-front.png?v=2',
    scaleBias: 1.01,
    yOffsetBias: -2,
  },
  {
    id: 'center',
    label: 'センター',
    rubyHtml: 'センター',
    category: 'mens',
    hasBangs: false,
    backUrl: './assets/hair/center-back.png?v=2',
    frontUrl: './assets/hair/center-front.png?v=2',
    scaleBias: 1.01,
    yOffsetBias: -2,
  },
  {
    id: 'spiky',
    label: 'ツンツン',
    rubyHtml: 'ツンツン',
    category: 'mens',
    hasBangs: true,
    backUrl: './assets/hair/spiky-back.png?v=2',
    frontUrl: './assets/hair/spiky-front.png?v=2',
    scaleBias: 1.02,
    yOffsetBias: -4,
  },
  {
    id: 'wolf',
    label: 'ウルフ',
    rubyHtml: 'ウルフ',
    category: 'mens',
    hasBangs: true,
    backUrl: './assets/hair/wolf-back.png?v=2',
    frontUrl: './assets/hair/wolf-front.png?v=2',
    scaleBias: 1.01,
    yOffsetBias: -2,
  },
  {
    id: 'ear',
    label: '耳下',
    rubyHtml: '<ruby>耳下<rt>みみした</rt></ruby>',
    category: 'long',
    hasBangs: false,
    backUrl: './assets/hair/ear-back.png?v=2',
    frontUrl: './assets/hair/ear-front.png?v=2',
    scaleBias: 1.0,
    yOffsetBias: 0,
  },
  {
    id: 'shoulder',
    label: '肩まで',
    rubyHtml: '<ruby>肩<rt>かた</rt></ruby>まで',
    category: 'long',
    hasBangs: false,
    backUrl: './assets/hair/shoulder-back.png?v=2',
    frontUrl: './assets/hair/shoulder-front.png?v=2',
    scaleBias: 1.0,
    yOffsetBias: 0,
  },
  {
    id: 'long',
    label: 'ロング',
    rubyHtml: 'ロング',
    category: 'long',
    hasBangs: false,
    backUrl: './assets/hair/long-back.png?v=2',
    frontUrl: './assets/hair/long-front.png?v=2',
    scaleBias: 1.0,
    yOffsetBias: 0,
  },
];

// Salon-grade realistic 3-stop photometric hair dye curves (before scene ambient/tint adaptation)
export const HAIR_COLORS = [
  {
    id: 'original',
    label: '元の色',
    rubyHtml: '<ruby>元<rt>もと</rt></ruby>の<ruby>色<rt>いろ</rt></ruby>',
    swatch: 'linear-gradient(135deg, #5a4c43 0%, #261f1b 100%)',
    curve: null,
  },
  {
    id: 'black',
    label: '黒',
    rubyHtml: '<ruby>黒<rt>くろ</rt></ruby>',
    swatch: '#1c1d22',
    curve: {
      shadow: [14, 14, 16],
      mid: [32, 32, 36],
      highlight: [88, 90, 98],
      strength: 0.90,
      rootDarkness: 0.14,
    },
  },
  {
    id: 'brown',
    label: '茶',
    rubyHtml: '<ruby>茶<rt>ちゃ</rt></ruby>',
    swatch: '#6e452a',
    curve: {
      shadow: [38, 22, 14],
      mid: [96, 60, 38],
      highlight: [164, 114, 78],
      strength: 0.88,
      rootDarkness: 0.18,
    },
  },
  {
    id: 'blonde',
    label: '金',
    rubyHtml: '<ruby>金<rt>きん</rt></ruby>',
    swatch: '#bfa074',
    curve: {
      // Natural milk-tea / ash blonde (never neon yellow!)
      shadow: [78, 60, 40],
      mid: [152, 124, 86],
      highlight: [212, 186, 142],
      strength: 0.88,
      rootDarkness: 0.24,
    },
  },
  {
    id: 'ash',
    label: '銀アッシュ',
    rubyHtml: '<ruby>銀<rt>ぎん</rt></ruby>アッシュ',
    swatch: '#8e96a2',
    curve: {
      shadow: [48, 52, 60],
      mid: [122, 128, 138],
      highlight: [194, 200, 212],
      strength: 0.88,
      rootDarkness: 0.24,
    },
  },
  {
    id: 'red',
    label: '赤',
    rubyHtml: '<ruby>赤<rt>あか</rt></ruby>',
    swatch: '#9c2c34',
    curve: {
      shadow: [46, 15, 18],
      mid: [126, 36, 44],
      highlight: [194, 82, 86],
      strength: 0.88,
      rootDarkness: 0.20,
    },
  },
  {
    id: 'blue',
    label: '青',
    rubyHtml: '<ruby>青<rt>あお</rt></ruby>',
    swatch: '#2a4f92',
    curve: {
      shadow: [16, 28, 58],
      mid: [38, 72, 142],
      highlight: [94, 138, 206],
      strength: 0.88,
      rootDarkness: 0.20,
    },
  },
  {
    id: 'purple',
    label: '紫',
    rubyHtml: '<ruby>紫<rt>むらさき</rt></ruby>',
    swatch: '#66368e',
    curve: {
      shadow: [38, 18, 58],
      mid: [94, 48, 138],
      highlight: [162, 110, 198],
      strength: 0.88,
      rootDarkness: 0.20,
    },
  },
];

// 12 Realistic Colored Contact Lens Palettes
export const IRIS_COLORS = [
  {
    id: 'original',
    label: '元の色',
    rubyHtml: '<ruby>元<rt>もと</rt></ruby>の<ruby>色<rt>いろ</rt></ruby>',
    swatch: 'linear-gradient(135deg, #4b382c 0%, #1c1410 100%)',
    palette: null,
  },
  {
    id: 'brown',
    label: 'ブラウン',
    rubyHtml: 'ブラウン',
    swatch: '#7d4d2a',
    palette: {
      limbal: [44, 24, 14],
      main: [128, 78, 42],
      inner: [180, 122, 68],
    },
  },
  {
    id: 'hazel',
    label: 'ヘーゼル',
    rubyHtml: 'ヘーゼル',
    swatch: '#9b7b3c',
    palette: {
      limbal: [52, 42, 22],
      main: [152, 126, 62],
      inner: [198, 166, 86],
    },
  },
  {
    id: 'gray',
    label: 'グレー',
    rubyHtml: 'グレー',
    swatch: '#7a8898',
    palette: {
      limbal: [42, 48, 58],
      main: [130, 142, 158],
      inner: [184, 192, 204],
    },
  },
  {
    id: 'lightblue',
    label: '水色',
    rubyHtml: '<ruby>水色<rt>みずいろ</rt></ruby>',
    swatch: '#5ab4e6',
    palette: {
      limbal: [32, 74, 112],
      main: [96, 178, 228],
      inner: [172, 222, 246],
    },
  },
  {
    id: 'red',
    label: '赤',
    rubyHtml: '<ruby>赤<rt>あか</rt></ruby>',
    swatch: '#c82b38',
    palette: {
      limbal: [74, 12, 18],
      main: [194, 38, 52],
      inner: [232, 92, 74],
    },
  },
  {
    id: 'green',
    label: '緑',
    rubyHtml: '<ruby>緑<rt>みどり</rt></ruby>',
    swatch: '#2a9c58',
    palette: {
      limbal: [18, 62, 34],
      main: [48, 158, 88],
      inner: [128, 204, 122],
    },
  },
  {
    id: 'blue',
    label: '青',
    rubyHtml: '<ruby>青<rt>あお</rt></ruby>',
    swatch: '#2876d8',
    palette: {
      limbal: [16, 44, 98],
      main: [46, 124, 218],
      inner: [122, 188, 244],
    },
  },
  {
    id: 'purple',
    label: '紫',
    rubyHtml: '<ruby>紫<rt>むらさき</rt></ruby>',
    swatch: '#8446cc',
    palette: {
      limbal: [46, 20, 88],
      main: [132, 72, 206],
      inner: [190, 136, 236],
    },
  },
  {
    id: 'gold',
    label: '金',
    rubyHtml: '<ruby>金<rt>きん</rt></ruby>',
    swatch: '#d69c28',
    palette: {
      limbal: [84, 54, 12],
      main: [212, 158, 42],
      inner: [242, 210, 108],
    },
  },
  {
    id: 'pink',
    label: 'ピンク',
    rubyHtml: 'ピンク',
    swatch: '#e06498',
    palette: {
      limbal: [96, 30, 62],
      main: [216, 98, 148],
      inner: [244, 162, 198],
    },
  },
  {
    id: 'silver',
    label: '白銀',
    rubyHtml: '<ruby>白銀<rt>しろがね</rt></ruby>',
    swatch: '#c8d4e2',
    palette: {
      limbal: [68, 78, 92],
      main: [192, 204, 218],
      inner: [230, 236, 244],
    },
  },
];

export const IRIS_FINISHES = [
  { id: 'natural', label: 'ナチュラル' },
  { id: 'vivid', label: 'くっきり' },
];

export const DEFAULT_EYE_STRENGTH = 0.72;

export const PRESETS = [
  {
    id: 'odd-red-green',
    label: '右が赤／左が緑',
    rubyHtml: '<ruby>右<rt>みぎ</rt></ruby>が<ruby>赤<rt>あか</rt></ruby>／<ruby>左<rt>ひだり</rt></ruby>が<ruby>緑<rt>みどり</rt></ruby>',
  },
  {
    id: 'long-blue',
    label: 'ロング＋青い瞳',
    rubyHtml: 'ロング＋<ruby>青<rt>あお</rt></ruby>い<ruby>瞳<rt>ひとみ</rt></ruby>',
  },
];

export const HAIR_CURVE_MAP = Object.fromEntries(
  HAIR_COLORS.map((c) => [c.id, c.curve])
);

export const IRIS_PALETTE_MAP = Object.fromEntries(
  IRIS_COLORS.map((c) => [c.id, c.palette])
);

export const HAIRSTYLE_MAP = Object.fromEntries(
  HAIRSTYLES.map((h) => [h.id, h])
);
