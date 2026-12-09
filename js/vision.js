/**
 * MediaPipe Tasks Vision wrapper (FaceLandmarker + ImageSegmenter).
 * Strictly self-hosted (no external network requests), serializes IMAGE/VIDEO mode switching,
 * handles GPU->CPU delegate fallback, and cleans up MPMask buffers immediately.
 */
import { MEDIAPIPE_PATHS } from './config.js?v=2';

export const RIGHT_EYE_IRIS = [468, 469, 470, 471, 472];
export const LEFT_EYE_IRIS = [473, 474, 475, 476, 477];

// Continuous 16-point eyelid contours (in normalized coordinates)
export const RIGHT_EYE_CONTOUR = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
export const LEFT_EYE_CONTOUR = [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398];

// Outer face boundary (36 points)
export const FACE_OVAL_INDICES = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288,
  397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];

export const RIGHT_EYEBROW_INDICES = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46];
export const LEFT_EYEBROW_INDICES = [336, 296, 334, 293, 300, 276, 283, 282, 295, 285];

function dist2D(a, b, w, h) {
  const dx = (a.x - b.x) * w;
  const dy = (a.y - b.y) * h;
  return Math.hypot(dx, dy);
}

function buildEyeMetric(landmarks, blendMap, isSubjectRight, width, height) {
  const irisIds = isSubjectRight ? RIGHT_EYE_IRIS : LEFT_EYE_IRIS;
  const contourIds = isSubjectRight ? RIGHT_EYE_CONTOUR : LEFT_EYE_CONTOUR;
  const cornerA = isSubjectRight ? 33 : 362;
  const cornerB = isSubjectRight ? 133 : 263;
  const vPairs = isSubjectRight
    ? [[159, 145], [160, 144], [158, 153]]
    : [[386, 374], [385, 380], [387, 373]];
  const blinkKey = isSubjectRight ? 'eyeBlinkRight' : 'eyeBlinkLeft';

  const centerLm = landmarks[irisIds[0]];
  if (!centerLm) return null;

  const cx = centerLm.x * width;
  const cy = centerLm.y * height;

  let rSum = 0;
  for (let i = 1; i < irisIds.length; i++) {
    const lm = landmarks[irisIds[i]];
    if (lm) {
      rSum += dist2D(centerLm, lm, width, height);
    }
  }
  const irisRadius = rSum / Math.max(1, irisIds.length - 1);

  const eyeWidth = dist2D(landmarks[cornerA], landmarks[cornerB], width, height);
  let vertSum = 0;
  for (const [u, l] of vPairs) {
    vertSum += dist2D(landmarks[u], landmarks[l], width, height);
  }
  const eyeOpening = vertSum / vPairs.length;
  const ear = eyeWidth > 1e-3 ? eyeOpening / eyeWidth : 0;
  const blinkScore = blendMap.get(blinkKey) ?? 0;

  const contour = contourIds.map((id) => ({
    x: landmarks[id].x * width,
    y: landmarks[id].y * height,
  }));

  // Top-most and bottom-most eyelid points for shading & guides
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of contour) {
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }

  const outOfBounds =
    centerLm.x < 0.015 ||
    centerLm.x > 0.985 ||
    centerLm.y < 0.015 ||
    centerLm.y > 0.985 ||
    irisRadius < 2.2;

  const isClosed = ear < 0.14 || blinkScore > 0.58;

  return {
    cx,
    cy,
    irisRadius,
    eyeWidth,
    eyeOpening,
    ear,
    blinkScore,
    contour,
    lidTopY: minY,
    lidBottomY: maxY,
    outOfBounds,
    isClosed,
    visible: !outOfBounds && !isClosed,
  };
}

export function extractFaceAnalysis(result, width, height) {
  const landmarks = result?.faceLandmarks?.[0];
  if (!landmarks || landmarks.length < 478) {
    return null;
  }

  const blendMap = new Map();
  const cats = result?.faceBlendshapes?.[0]?.categories;
  if (Array.isArray(cats)) {
    for (const c of cats) {
      blendMap.set(c.categoryName, c.score);
    }
  }

  // Raw anatomical coordinates (unmirrored image frame)
  const rawRightEye = buildEyeMetric(landmarks, blendMap, true, width, height);
  const rawLeftEye = buildEyeMetric(landmarks, blendMap, false, width, height);
  if (!rawRightEye || !rawLeftEye) return null;

  // Estimate head yaw asymmetry using nose tip (#1) vs cheek extremes (#234 right cheek, #454 left cheek)
  const nose = landmarks[1];
  const rCheek = landmarks[234];
  const lCheek = landmarks[454];
  const forehead = landmarks[10];
  const chin = landmarks[152];

  const dRight = dist2D(nose, rCheek, width, height);
  const dLeft = dist2D(nose, lCheek, width, height);
  const yawRatio = (dRight - dLeft) / Math.max(1, dRight + dLeft); // 0=front, +/-1=profile

  // Also check relative eye width foreshortening
  const maxEyeW = Math.max(rawRightEye.eyeWidth, rawLeftEye.eyeWidth, 1);
  const rightEyeRatio = rawRightEye.eyeWidth / maxEyeW;
  const leftEyeRatio = rawLeftEye.eyeWidth / maxEyeW;

  // Turn off iris overlays on strong side profile (yawRatio > 0.34 ~ 35+ deg) or occluded far eye
  const extremeProfile = Math.abs(yawRatio) > 0.34;
  const strongTurn = Math.abs(yawRatio) > 0.28;
  if (extremeProfile) {
    rawRightEye.visible = false;
    rawRightEye.occluded = true;
    rawLeftEye.visible = false;
    rawLeftEye.occluded = true;
  } else {
    if (strongTurn || rightEyeRatio < 0.52) {
      if (yawRatio < -0.25 || rightEyeRatio < 0.52) {
        rawRightEye.visible = false;
        rawRightEye.occluded = true;
      }
    }
    if (strongTurn || leftEyeRatio < 0.52) {
      if (yawRatio > 0.25 || leftEyeRatio < 0.52) {
        rawLeftEye.visible = false;
        rawLeftEye.occluded = true;
      }
    }
  }

  // Head geometry for hair placement
  const eyeMidX = (rawRightEye.cx + rawLeftEye.cx) * 0.5;
  const eyeMidY = (rawRightEye.cy + rawLeftEye.cy) * 0.5;
  const rollRad = Math.atan2(rawLeftEye.cy - rawRightEye.cy, rawLeftEye.cx - rawRightEye.cx);

  const faceW = dist2D(rCheek, lCheek, width, height);
  const faceH = dist2D(forehead, chin, width, height);

  // Face center bounds check
  const faceOutOfFrame =
    nose.x < 0.04 ||
    nose.x > 0.96 ||
    forehead.y < -0.08 ||
    chin.y > 1.08 ||
    faceW < width * 0.07;

  const faceOval = FACE_OVAL_INDICES.map((id) => ({
    x: landmarks[id].x * width,
    y: landmarks[id].y * height,
  }));
  const rightBrow = RIGHT_EYEBROW_INDICES.map((id) => ({
    x: landmarks[id].x * width,
    y: landmarks[id].y * height,
  }));
  const leftBrow = LEFT_EYEBROW_INDICES.map((id) => ({
    x: landmarks[id].x * width,
    y: landmarks[id].y * height,
  }));

  return {
    width,
    height,
    rawRightEye,
    rawLeftEye,
    yawRatio,
    strongProfile: Math.abs(yawRatio) > 0.34,
    faceOutOfFrame,
    rollRad,
    eyeMid: { x: eyeMidX, y: eyeMidY },
    forehead: { x: forehead.x * width, y: forehead.y * height },
    chin: { x: chin.x * width, y: chin.y * height },
    rightCheek: { x: rCheek.x * width, y: rCheek.y * height },
    leftCheek: { x: lCheek.x * width, y: lCheek.y * height },
    faceW,
    faceH,
    faceOval,
    rightBrow,
    leftBrow,
  };
}

export class VisionEngine {
  constructor() {
    this.faceLandmarker = null;
    this.hairSegmenter = null;
    this.runningMode = 'IMAGE';
    this.delegate = null;
    this.hairLabelIndex = 1;
    this.lastVideoTsMs = 0;
    this._queue = Promise.resolve();
    this._ready = false;
    this._initPromise = null;
  }

  isReady() {
    return this._ready;
  }

  async init() {
    if (this._ready) return;
    if (this._initPromise) return this._initPromise;

    this._initPromise = (async () => {
      try {
        const visionPkg = await import(MEDIAPIPE_PATHS.bundleUrl);
        const { FilesetResolver, FaceLandmarker, ImageSegmenter } = visionPkg;
        const fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_PATHS.wasmBasePath);

        const tryCreate = async (delegate) => {
          const faceLandmarker = await FaceLandmarker.createFromOptions(fileset, {
            baseOptions: {
              modelAssetPath: MEDIAPIPE_PATHS.faceLandmarkerModel,
              delegate,
            },
            runningMode: 'IMAGE',
            numFaces: 1,
            minFaceDetectionConfidence: 0.45,
            minFacePresenceConfidence: 0.45,
            minTrackingConfidence: 0.45,
            outputFaceBlendshapes: true,
            outputFacialTransformationMatrixes: true,
          });

          const hairSegmenter = await ImageSegmenter.createFromOptions(fileset, {
            baseOptions: {
              modelAssetPath: MEDIAPIPE_PATHS.hairSegmenterModel,
              delegate,
            },
            runningMode: 'IMAGE',
            outputConfidenceMasks: true,
            outputCategoryMask: false,
          });

          return { faceLandmarker, hairSegmenter, delegate };
        };

        let created;
        try {
          created = await tryCreate('GPU');
        } catch (gpuErr) {
          console.warn('MediaPipe GPU delegate unavailable, falling back to CPU:', gpuErr);
          created = await tryCreate('CPU');
        }

        this.faceLandmarker = created.faceLandmarker;
        this.hairSegmenter = created.hairSegmenter;
        this.delegate = created.delegate;
        this.runningMode = 'IMAGE';

        if (typeof this.hairSegmenter.getLabels === 'function') {
          const labels = this.hairSegmenter.getLabels();
          const idx = labels.indexOf('hair');
          if (idx >= 0) this.hairLabelIndex = idx;
        }
        this._ready = true;
      } catch (err) {
        this._initPromise = null;
        const wrapped = new Error(err?.message || 'MediaPipe initialization failed');
        wrapped.code = 'MODEL_INIT_FAILED';
        throw wrapped;
      }
    })();

    return this._initPromise;
  }

  _enqueue(fn) {
    const task = this._queue.then(fn);
    this._queue = task.catch(() => {});
    return task;
  }

  async _ensureMode(mode) {
    if (!this._ready) await this.init();
    if (this.runningMode === mode) return;
    await this.faceLandmarker.setOptions({ runningMode: mode });
    await this.hairSegmenter.setOptions({ runningMode: mode });
    this.runningMode = mode;
    if (mode === 'VIDEO') {
      this.lastVideoTsMs = Math.max(this.lastVideoTsMs, Math.floor(performance.now()));
    }
  }

  _extractHairMaskFromResult(segResult) {
    const masks = segResult?.confidenceMasks;
    if (!masks || masks.length === 0) return null;
    const targetMask = masks[this.hairLabelIndex] ?? masks[masks.length - 1];
    if (!targetMask) return null;
    const data = new Float32Array(targetMask.getAsFloat32Array());
    return {
      width: targetMask.width,
      height: targetMask.height,
      data,
    };
  }

  async analyzeImage(imageSource, width, height) {
    return this._enqueue(async () => {
      await this._ensureMode('IMAGE');
      const faceResult = this.faceLandmarker.detect(imageSource);
      const face = extractFaceAnalysis(faceResult, width, height);

      let hairMask = null;
      this.hairSegmenter.segment(imageSource, (segResult) => {
        hairMask = this._extractHairMaskFromResult(segResult);
      });

      return { face, hairMask };
    });
  }

  async analyzeVideoFrame(videoElement, width, height, { runSegmentation = true } = {}) {
    return this._enqueue(async () => {
      await this._ensureMode('VIDEO');
      const ts = Math.max(Math.round(performance.now()), this.lastVideoTsMs + 1);
      this.lastVideoTsMs = ts;

      const faceResult = this.faceLandmarker.detectForVideo(videoElement, ts);
      const face = extractFaceAnalysis(faceResult, width, height);

      let hairMask = null;
      if (runSegmentation) {
        this.hairSegmenter.segmentForVideo(videoElement, ts, (segResult) => {
          hairMask = this._extractHairMaskFromResult(segResult);
        });
      }

      return { face, hairMask, timestamp: ts };
    });
  }

  close() {
    this.faceLandmarker?.close();
    this.hairSegmenter?.close();
    this.faceLandmarker = null;
    this.hairSegmenter = null;
    this._ready = false;
  }
}
