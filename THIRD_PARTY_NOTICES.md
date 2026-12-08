# Third-Party Notices and Asset Attribution

このプロジェクト「へんしんミラー」は、以下のサードパーティ製ソフトウェア・機械学習モデルおよびオリジナル透過素材を同梱・使用しています。すべての JS・WASM・モデル・画像は同一配信元（self-hosted）から配信され、外部サーバーへの通信や計測タグは一切含まれません。

---

## 1. @mediapipe/tasks-vision

- **Package**: `@mediapipe/tasks-vision`
- **Pinned Version**: `0.10.35`（`1.3.0` 系は外部メトリクス送信 `odml.pa.googleapis.com` を含むため、外部送信ゼロの `0.10.35` に固定）
- **Copyright**: Google LLC / MediaPipe Authors
- **License**: Apache License, Version 2.0
- **Source**: https://www.npmjs.com/package/@mediapipe/tasks-vision/v/0.10.35
- **Bundled Files** (同一配信元 `public/vendor/mediapipe/`):
  - `vision_bundle.mjs`
  - `wasm/vision_wasm_internal.js`, `wasm/vision_wasm_internal.wasm`
  - `wasm/vision_wasm_module_internal.js`, `wasm/vision_wasm_module_internal.wasm`
  - `wasm/vision_wasm_nosimd_internal.js`, `wasm/vision_wasm_nosimd_internal.wasm`
  - `LICENSE` (Apache License 2.0 全文)

---

## 2. MediaPipe Face Landmarker Model

- **Model**: `face_landmarker.task` (float16, version 1)
- **Source URL**: https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
- **SHA-256**: `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`
- **License**: Apache License, Version 2.0（Google MediaPipe Models）
- **Local Path**: `public/vendor/mediapipe/models/face_landmarker.task`

---

## 3. MediaPipe Hair Segmenter Model

- **Model**: `hair_segmenter.tflite` (float32, version 1)
- **Source URL**: https://storage.googleapis.com/mediapipe-models/image_segmenter/hair_segmenter/float32/1/hair_segmenter.tflite
- **SHA-256**: `2628cf3ce5f695f604cbea2841e00befcaa3624bf80caf3664bef2656d59bf84`
- **License**: Apache License, Version 2.0（Google MediaPipe Models）
- **Local Path**: `public/vendor/mediapipe/models/hair_segmenter.tflite`

---

## 4. オリジナル髪延長透過素材（Original Hair Extension Assets）

- **Files**: `public/assets/hair/ear-back.png`, `ear-front.png`, `shoulder-back.png`, `shoulder-front.png`, `long-back.png`, `long-front.png`
- **Origin**: 本プロジェクト用に独自生成・透過処理したオリジナルの髪延長レイヤー素材（実在人物の写真ではありません）
- **License**: 本リポジトリのプライベート家族利用・配布条件に準拠し、同一配信元から配布可能。
