/**
 * Configuration, color palettes, asset anchors, and local same-origin MediaPipe paths
 * for Henshin Mirror.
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
    backUrl: null,
    frontUrl: null,
  },
  {
    id: 'ear',
    label: '耳下',
    rubyHtml: '<ruby>耳下<rt>みみした</rt></ruby>',
    backUrl: './assets/hair/ear-back.png',
    frontUrl: './assets/hair/ear-front.png',
  },
  {
    id: 'shoulder',
    label: '肩まで',
    rubyHtml: '<ruby>肩<rt>かた</rt></ruby>まで',
    backUrl: './assets/hair/shoulder-back.png',
    frontUrl: './assets/hair/shoulder-front.png',
  },
  {
    id: 'long',
    label: 'ロング',
    rubyHtml: 'ロング',
    backUrl: './assets/hair/long-back.png',
    frontUrl: './assets/hair/long-front.png',
  },
];

export const HAIR_COLORS = [
  {
    id: 'original',
    label: '元の色',
    rubyHtml: '<ruby>元<rt>もと</rt></ruby>の<ruby>色<rt>いろ</rt></ruby>',
    swatch: 'linear-gradient(135deg, #6b5d54 0%, #2d2622 100%)',
    curve: null,
  },
  {
    id: 'black',
    label: '黒',
    rubyHtml: '<ruby>黒<rt>くろ</rt></ruby>',
    swatch: '#1c1d22',
    curve: {
      shadow: [14, 14, 16],
      mid: [32, 33, 38],
      highlight: [84, 86, 95],
      strength: 0.90,
    },
  },
  {
    id: 'brown',
    label: '茶',
    rubyHtml: '<ruby>茶<rt>ちゃ</rt></ruby>',
    swatch: '#7c4827',
    curve: {
      shadow: [44, 24, 13],
      mid: [112, 65, 36],
      highlight: [192, 130, 78],
      strength: 0.88,
    },
  },
  {
    id: 'blonde',
    label: '金',
    rubyHtml: '<ruby>金<rt>きん</rt></ruby>',
    swatch: '#d9aa48',
    curve: {
      shadow: [106, 76, 30],
      mid: [198, 154, 72],
      highlight: [246, 218, 142],
      strength: 0.90,
    },
  },
  {
    id: 'blue',
    label: '青',
    rubyHtml: '<ruby>青<rt>あお</rt></ruby>',
    swatch: '#2759b8',
    curve: {
      shadow: [16, 36, 82],
      mid: [38, 88, 184],
      highlight: [110, 168, 242],
      strength: 0.89,
    },
  },
  {
    id: 'purple',
    label: '紫',
    rubyHtml: '<ruby>紫<rt>むらさき</rt></ruby>',
    swatch: '#7032a8',
    curve: {
      shadow: [48, 20, 78],
      mid: [112, 48, 168],
      highlight: [186, 120, 228],
      strength: 0.89,
    },
  },
];

export const IRIS_COLORS = [
  {
    id: 'original',
    label: '元の色',
    rubyHtml: '<ruby>元<rt>もと</rt></ruby>の<ruby>色<rt>いろ</rt></ruby>',
    swatch: 'linear-gradient(135deg, #4b382c 0%, #1c1410 100%)',
    palette: null,
  },
  {
    id: 'red',
    label: '赤',
    rubyHtml: '<ruby>赤<rt>あか</rt></ruby>',
    swatch: '#d22432',
    palette: {
      limbal: [96, 10, 18],
      main: [212, 34, 48],
      inner: [244, 98, 66],
    },
  },
  {
    id: 'green',
    label: '緑',
    rubyHtml: '<ruby>緑<rt>みどり</rt></ruby>',
    swatch: '#23a455',
    palette: {
      limbal: [12, 74, 34],
      main: [36, 174, 86],
      inner: [122, 216, 114],
    },
  },
  {
    id: 'blue',
    label: '青',
    rubyHtml: '<ruby>青<rt>あお</rt></ruby>',
    swatch: '#227de5',
    palette: {
      limbal: [12, 48, 116],
      main: [40, 134, 236],
      inner: [120, 200, 250],
    },
  },
  {
    id: 'purple',
    label: '紫',
    rubyHtml: '<ruby>紫<rt>むらさき</rt></ruby>',
    swatch: '#8c42dc',
    palette: {
      limbal: [58, 20, 110],
      main: [142, 66, 222],
      inner: [204, 138, 248],
    },
  },
  {
    id: 'gold',
    label: '金',
    rubyHtml: '<ruby>金<rt>きん</rt></ruby>',
    swatch: '#dfa520',
    palette: {
      limbal: [102, 66, 10],
      main: [222, 166, 36],
      inner: [250, 220, 108],
    },
  },
];

export const DEFAULT_EYE_STRENGTH = 0.78;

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
