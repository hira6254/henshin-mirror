/**
 * Photorealistic colored-contact iris renderer (v2).
 * - Sub-pixel dark-iris centroid snapping & horizontal radius fit (locks accurately onto real pupil even through glasses).
 * - Live EMA temporal smoothing to eliminate jitter.
 * - Local eye-exposure adaptation so contacts never glow unnaturally in dim indoor rooms.
 * - 2x2 sub-pixel eyelid contour anti-aliasing, minimum pupil core guarantee, catchlight & sclera guards.
 * - Supports 'natural' (1day lens realism) and 'vivid' (defined cosplay/odd-eye) finishes.
 */
import { IRIS_PALETTE_MAP } from './config.js?v=2';

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Precompute procedural 2D radial stroma lookup [128 radii x 256 angles]
const RADIAL_BINS = 128;
const ANGLE_BINS = 256;
const STROMA_LUT = (() => {
  const lut = new Float32Array(RADIAL_BINS * ANGLE_BINS);
  for (let ai = 0; ai < ANGLE_BINS; ai++) {
    const theta = (ai / ANGLE_BINS) * Math.PI * 2;
    const f1 = Math.sin(theta * 23 + 0.4) * 0.34;
    const f2 = Math.sin(theta * 47 + 1.9) * 0.24;
    const f3 = Math.cos(theta * 79 - 0.8) * 0.18;
    const f4 = Math.sin(theta * 13 + 2.3) * 0.24;
    for (let ri = 0; ri < RADIAL_BINS; ri++) {
      const r = ri / (RADIAL_BINS - 1);
      const collarette = Math.exp(-Math.pow((r - 0.45) / 0.08, 2)) * 0.26;
      const radialMod = Math.sin(r * 16 + theta * 3) * 0.11;
      const fiber = (f1 + f2 + f3 + f4) * (0.65 + 0.35 * Math.sin(r * 9.0)) + collarette + radialMod;
      lut[ri * ANGLE_BINS + ai] = Math.max(-0.45, Math.min(0.45, fiber));
    }
  }
  return lut;
})();

function sampleStroma(rn, theta) {
  const ri = Math.max(0, Math.min(RADIAL_BINS - 1, Math.round(rn * (RADIAL_BINS - 1))));
  let normAngle = theta / (Math.PI * 2);
  normAngle = normAngle - Math.floor(normAngle);
  const ai = Math.max(0, Math.min(ANGLE_BINS - 1, Math.round(normAngle * (ANGLE_BINS - 1))));
  return STROMA_LUT[ri * ANGLE_BINS + ai];
}

function pointInPolygon(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToPolygonEdges(px, py, poly) {
  let minD2 = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const ax = poly[j].x;
    const ay = poly[j].y;
    const bx = poly[i].x;
    const by = poly[i].y;
    const vx = bx - ax;
    const vy = by - ay;
    const len2 = vx * vx + vy * vy;
    let t = len2 > 1e-6 ? ((px - ax) * vx + (py - ay) * vy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const dx = px - (ax + t * vx);
    const dy = py - (ay + t * vy);
    const d2 = dx * dx + dy * dy;
    if (d2 < minD2) minD2 = d2;
  }
  return Math.sqrt(minD2);
}

/**
 * Resolve subject's right & left eye descriptors from unmirrored frame landmarks.
 */
export function resolveSubjectEyes(face, isMirroredPhoto) {
  if (!face) return { rightEye: null, leftEye: null };
  if (isMirroredPhoto) {
    return {
      rightEye: face.rawLeftEye,
      leftEye: face.rawRightEye,
    };
  }
  return {
    rightEye: face.rawRightEye,
    leftEye: face.rawLeftEye,
  };
}

// Per-eye live temporal smoothing state
const eyeSmoother = {
  right: null,
  left: null,
};

export function resetIrisSmoothing() {
  eyeSmoother.right = null;
  eyeSmoother.left = null;
}

function smoothEyePose(key, cx, cy, r, isLive) {
  if (!isLive) return { cx, cy, r };
  const prev = eyeSmoother[key];
  if (!prev || Math.hypot(cx - prev.cx, cy - prev.cy) > r * 0.65) {
    eyeSmoother[key] = { cx, cy, r };
    return { cx, cy, r };
  }
  const alpha = 0.45;
  const next = {
    cx: prev.cx * (1 - alpha) + cx * alpha,
    cy: prev.cy * (1 - alpha) + cy * alpha,
    r: prev.r * (1 - alpha) + r * alpha,
  };
  eyeSmoother[key] = next;
  return next;
}

/**
 * Sub-pixel dark iris center snap + horizontal dark-iris boundary fit.
 */
function refineIrisGeometry(data, bw, bh, x0, y0, eye, insetContour) {
  const searchR = Math.max(2.5, eye.irisRadius * 0.42);
  let sumW = 0;
  let sumX = 0;
  let sumY = 0;

  // Compute local brightest white reference inside eye box (sclera/catchlight) for ambient exposure
  let whiteSum = 0;
  let whiteCount = 0;

  for (let py = 0; py < bh; py++) {
    const gy = y0 + py;
    const dy = gy - eye.cy;
    for (let px = 0; px < bw; px++) {
      const gx = x0 + px;
      const dx = gx - eye.cx;
      const idx = (py * bw + px) * 4;
      const r0 = data[idx];
      const g0 = data[idx + 1];
      const b0 = data[idx + 2];
      const lum = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
      const sat = Math.max(r0, g0, b0) - Math.min(r0, g0, b0);

      if (sat < 30 && lum > 115 && lum < 235 && pointInPolygon(gx, gy, insetContour)) {
        whiteSum += lum;
        whiteCount++;
      }

      const d2 = dx * dx + dy * dy;
      if (d2 <= searchR * searchR && pointInPolygon(gx, gy, insetContour)) {
        // Ignore warm skin pixels
        if (lum > 105 && r0 > g0 + 14 && r0 > b0 + 22) continue;
        // Favor dark iris/pupil pixels near MediaPipe center, mildly avoiding top lash line
        if (gy < eye.lidTopY + eye.eyeOpening * 0.15) continue;
        const darkScore = Math.max(0, 125 - lum) / 125;
        const prox = 1.0 - Math.sqrt(d2) / (searchR * 1.35);
        const w = darkScore * darkScore * prox;
        sumW += w;
        sumX += gx * w;
        sumY += gy * w;
      }
    }
  }

  let snapX = eye.cx;
  let snapY = eye.cy;
  if (sumW > 0.15) {
    const candX = sumX / sumW;
    const candY = sumY / sumW;
    const shift = Math.hypot(candX - eye.cx, candY - eye.cy);
    const maxShift = Math.max(1.5, eye.irisRadius * 0.22);
    if (shift <= maxShift) {
      snapX = candX;
      snapY = candY;
    } else {
      snapX = eye.cx + ((candX - eye.cx) / shift) * maxShift;
      snapY = eye.cy + ((candY - eye.cy) / shift) * maxShift;
    }
  }

  // Refine horizontal iris radius by scanning outward from snapX at y=round(snapY)
  const scanY = Math.max(0, Math.min(bh - 1, Math.round(snapY - y0)));
  const startX = Math.max(0, Math.min(bw - 1, Math.round(snapX - x0)));
  const darkThresh = whiteCount > 4 ? Math.min(132, (whiteSum / whiteCount) * 0.72) : 112;
  let leftDist = eye.irisRadius;
  for (let px = startX; px >= 0; px--) {
    const idx = (scanY * bw + px) * 4;
    const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    if (lum > darkThresh) {
      leftDist = startX - px;
      break;
    }
  }
  let rightDist = eye.irisRadius;
  for (let px = startX; px < bw; px++) {
    const idx = (scanY * bw + px) * 4;
    const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    if (lum > darkThresh) {
      rightDist = px - startX;
      break;
    }
  }
  const estR = (leftDist + rightDist) * 0.5;
  const clampedEstR = Math.max(eye.irisRadius * 0.86, Math.min(eye.irisRadius * 1.06, estR));
  const fittedRadius = eye.irisRadius * 0.72 + clampedEstR * 0.28;

  const scleraMean = whiteCount > 3 ? whiteSum / whiteCount : 165;
  const eyeExposure = Math.max(0.58, Math.min(1.12, scleraMean / 168));

  return { cx: snapX, cy: snapY, r: fittedRadius, eyeExposure };
}

function applySingleEyeContact(ctx, canvasW, canvasH, eyeKey, eye, palette, strength, finish, isLive) {
  if (!eye || !eye.visible || !palette || strength <= 0.01) return;

  const rBound = eye.irisRadius * 1.08;
  const insetContour = eye.contour.map((pt) => ({
    x: eye.cx + (pt.x - eye.cx) * 0.955,
    y: eye.cy + (pt.y - eye.cy) * 0.945,
  }));

  const x0 = Math.max(0, Math.floor(eye.cx - rBound - 3));
  const y0 = Math.max(0, Math.floor(eye.cy - rBound - 3));
  const x1 = Math.min(canvasW - 1, Math.ceil(eye.cx + rBound + 3));
  const y1 = Math.min(canvasH - 1, Math.ceil(eye.cy + rBound + 3));
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  if (bw <= 3 || bh <= 3) return;

  const imgData = ctx.getImageData(x0, y0, bw, bh);
  const data = imgData.data;

  // Real-time eyelid-occlusion pixel guard (catches blink lag between video frames & tracker)
  let centerSumLum = 0;
  let centerWarmCount = 0;
  let centerCount = 0;
  const checkR = Math.max(2, eye.irisRadius * 0.36);
  for (let py = 0; py < bh; py++) {
    const dy = (y0 + py) - eye.cy;
    for (let px = 0; px < bw; px++) {
      const dx = (x0 + px) - eye.cx;
      if (dx * dx + dy * dy <= checkR * checkR) {
        const idx = (py * bw + px) * 4;
        const r0 = data[idx];
        const g0 = data[idx + 1];
        const b0 = data[idx + 2];
        const lum0 = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
        centerSumLum += lum0;
        if (lum0 > 105 && r0 > g0 + 10 && r0 > b0 + 20) {
          centerWarmCount++;
        }
        centerCount++;
      }
    }
  }
  if (centerCount > 0) {
    if (centerSumLum / centerCount > 125 || centerWarmCount / centerCount > 0.6) {
      return;
    }
  }

  // Sub-pixel dark iris snap + live smoothing
  const refined = refineIrisGeometry(data, bw, bh, x0, y0, eye, insetContour);
  const posed = smoothEyePose(eyeKey, refined.cx, refined.cy, refined.r, isLive);
  const targetCx = posed.cx;
  const targetCy = posed.cy;
  const irisR = posed.r;
  const eyeExposure = refined.eyeExposure;

  const isNatural = finish !== 'vivid';
  const finishBlend = isNatural ? 0.74 : 0.94;
  const outerSoftStart = isNatural ? 0.78 : 0.87;
  const outerSoftEnd = isNatural ? 0.98 : 1.01;
  const effStrength = Math.max(0, Math.min(1, strength)) * finishBlend;

  // Guarantee crisp dark pupil core even on small mobile front-camera irises
  const pupilCoreRn = Math.max(0.27, Math.min(0.36, 2.2 / Math.max(3, irisR)));
  const pupilFadeEndRn = Math.min(0.47, pupilCoreRn + 0.12);

  const lidShadowTop = eye.lidTopY;
  const lidShadowSpan = Math.max(4, eye.eyeOpening * 0.48);

  for (let py = 0; py < bh; py++) {
    const gy = y0 + py;
    const dy = gy - targetCy;
    // Upper eyelid natural socket shadow (top ~35% of opening)
    const lidShade = 0.55 + 0.45 * smoothstep(lidShadowTop, lidShadowTop + lidShadowSpan, gy);

    for (let px = 0; px < bw; px++) {
      const gx = x0 + px;
      const dx = gx - targetCx;
      const d = Math.hypot(dx, dy);
      const rn = d / Math.max(1e-3, irisR);

      if (rn >= outerSoftEnd) continue;
      if (!pointInPolygon(gx, gy, insetContour)) continue;

      const idx = (py * bw + px) * 4;
      const origR = data[idx];
      const origG = data[idx + 1];
      const origB = data[idx + 2];
      const lum = 0.299 * origR + 0.587 * origG + 0.114 * origB;
      const sat = Math.max(origR, origG, origB) - Math.min(origR, origG, origB);

      // Inside crisp pupil core: preserve dark pupil & catchlight; slightly deepen washed-out webcam pupil
      if (rn <= pupilCoreRn) {
        if (lum > 38 && lum < 120) {
          const dim = 1.0 - 0.18 * (1.0 - rn / pupilCoreRn);
          data[idx] = Math.round(origR * dim);
          data[idx + 1] = Math.round(origG * dim);
          data[idx + 2] = Math.round(origB * dim);
        }
        continue;
      }

      // 2x2 sub-pixel eyelid edge anti-aliasing near lid margin
      const edgeDist = distToPolygonEdges(gx, gy, insetContour);
      let lidAlpha;
      if (edgeDist >= 2.1) {
        lidAlpha = 1.0;
      } else {
        let hits = 0;
        if (pointInPolygon(gx - 0.25, gy - 0.25, insetContour)) hits++;
        if (pointInPolygon(gx + 0.25, gy - 0.25, insetContour)) hits++;
        if (pointInPolygon(gx - 0.25, gy + 0.25, insetContour)) hits++;
        if (pointInPolygon(gx + 0.25, gy + 0.25, insetContour)) hits++;
        lidAlpha = (hits * 0.25) * smoothstep(0.0, 1.9, edgeDist);
      }
      if (lidAlpha <= 0.01) continue;

      // Protect bright catchlights (eye reflections & glasses glare) + white sclera edges
      const catchlightKeep = 1.0 - smoothstep(132, 192, lum);
      const scleraGuard = rn > 0.72 && lum > 118 && sat < 28 ? 0.10 : 1.0;

      const pupilFade = smoothstep(pupilCoreRn, pupilFadeEndRn, rn);
      const outerFade = 1.0 - smoothstep(outerSoftStart, outerSoftEnd, rn);
      const alpha = effStrength * lidAlpha * pupilFade * outerFade * catchlightKeep * scleraGuard;
      if (alpha <= 0.01) continue;

      const theta = Math.atan2(dy, dx);
      const fiber = sampleStroma(rn, theta);

      let targetR, targetG, targetB;
      if (rn < 0.54) {
        const t = smoothstep(0.36, 0.54, rn);
        targetR = palette.inner[0] * (1 - t) + palette.main[0] * t;
        targetG = palette.inner[1] * (1 - t) + palette.main[1] * t;
        targetB = palette.inner[2] * (1 - t) + palette.main[2] * t;
      } else if (rn < 0.82) {
        targetR = palette.main[0];
        targetG = palette.main[1];
        targetB = palette.main[2];
      } else {
        const t = smoothstep(0.80, 0.96, rn);
        targetR = palette.main[0] * (1 - t) + palette.limbal[0] * t;
        targetG = palette.main[1] * (1 - t) + palette.limbal[1] * t;
        targetB = palette.main[2] * (1 - t) + palette.limbal[2] * t;
      }

      // Physical exposure-coupled iris luminance modulation (realistic in dim rooms & bright daylight)
      const naturalDepth = 0.46 + 0.52 * Math.max(0.10, Math.min(1.0, (lum - 10) / 80));
      const fiberGain = 1.0 + fiber * (isNatural ? 0.34 : 0.44);
      const gain = naturalDepth * fiberGain * lidShade * eyeExposure;

      const dyedR = Math.min(255, targetR * gain);
      const dyedG = Math.min(255, targetG * gain);
      const dyedB = Math.min(255, targetB * gain);

      data[idx] = Math.round(origR * (1 - alpha) + dyedR * alpha);
      data[idx + 1] = Math.round(origG * (1 - alpha) + dyedG * alpha);
      data[idx + 2] = Math.round(origB * (1 - alpha) + dyedB * alpha);
    }
  }

  ctx.putImageData(imgData, x0, y0);
}

export function renderIrisEffects(ctx, width, height, face, eyeState, isMirroredPhoto, { eyeFinish = 'natural', isLive = false } = {}) {
  if (!face || face.faceOutOfFrame) {
    if (isLive) resetIrisSmoothing();
    return;
  }
  const { rightEye, leftEye } = resolveSubjectEyes(face, isMirroredPhoto);

  if (eyeState.right.color !== 'original') {
    const palette = IRIS_PALETTE_MAP[eyeState.right.color];
    applySingleEyeContact(ctx, width, height, 'right', rightEye, palette, eyeState.right.strength, eyeFinish, isLive);
  }
  if (eyeState.left.color !== 'original') {
    const palette = IRIS_PALETTE_MAP[eyeState.left.color];
    applySingleEyeContact(ctx, width, height, 'left', leftEye, palette, eyeState.left.strength, eyeFinish, isLive);
  }
}
