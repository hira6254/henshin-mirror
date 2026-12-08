/**
 * Photorealistic colored-contact iris renderer.
 * - Maps subject-centric right/left eyes cleanly (supports mirror-photo swap without flipping photo).
 * - Clips strictly inside inset eyelid contour.
 * - Preserves natural pupil, white sclera, specular catchlights, and upper-eyelid shadow.
 * - Automatically disables closed, occluded, or out-of-frame eyes.
 */
import { IRIS_PALETTE_MAP } from './config.js';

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
    const f1 = Math.sin(theta * 23 + 0.4) * 0.35;
    const f2 = Math.sin(theta * 47 + 1.9) * 0.25;
    const f3 = Math.cos(theta * 79 - 0.8) * 0.18;
    const f4 = Math.sin(theta * 13 + 2.3) * 0.22;
    for (let ri = 0; ri < RADIAL_BINS; ri++) {
      const r = ri / (RADIAL_BINS - 1);
      // Collarette ridge around r ~ 0.44 and radial crypt fibers through 0.35..0.88
      const collarette = Math.exp(-Math.pow((r - 0.44) / 0.08, 2)) * 0.28;
      const radialMod = Math.sin(r * 16 + theta * 3) * 0.12;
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
 * Note: For live camera, the raw frame is unmirrored before final mirror display, so
 * rawRightEye IS subject's right eye. Only saved mirror-flipped photos swap correspondence.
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

function applySingleEyeContact(ctx, canvasW, canvasH, eye, palette, strength) {
  if (!eye || !eye.visible || !palette || strength <= 0.01) return;

  const r = eye.irisRadius * 1.03;
  // Slightly inset eyelid contour (4%) so pigment never touches lash line or pink lid margin
  const insetContour = eye.contour.map((pt) => ({
    x: eye.cx + (pt.x - eye.cx) * 0.96,
    y: eye.cy + (pt.y - eye.cy) * 0.95,
  }));

  const x0 = Math.max(0, Math.floor(eye.cx - r - 2));
  const y0 = Math.max(0, Math.floor(eye.cy - r - 2));
  const x1 = Math.min(canvasW - 1, Math.ceil(eye.cx + r + 2));
  const y1 = Math.min(canvasH - 1, Math.ceil(eye.cy + r + 2));
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  if (bw <= 2 || bh <= 2) return;

  const imgData = ctx.getImageData(x0, y0, bw, bh);
  const data = imgData.data;

  // Real-time eyelid-occlusion pixel guard (catches blink lag between video frames & tracker):
  // An open eye has a dark pupil/iris center; closed eyelid skin is noticeably brighter and warm-toned.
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
    const meanCenterLum = centerSumLum / centerCount;
    if (meanCenterLum > 125 || centerWarmCount / centerCount > 0.6) {
      return;
    }
  }

  const lidShadowTop = eye.lidTopY;
  const lidShadowSpan = Math.max(4, eye.eyeOpening * 0.45);
  const effStrength = Math.max(0, Math.min(1, strength));

  for (let py = 0; py < bh; py++) {
    const gy = y0 + py;
    const dy = gy - eye.cy;
    // Upper eyelid soft occlusion shadow
    const lidShade = 0.62 + 0.38 * smoothstep(lidShadowTop, lidShadowTop + lidShadowSpan, gy);

    for (let px = 0; px < bw; px++) {
      const gx = x0 + px;
      const dx = gx - eye.cx;
      const d = Math.hypot(dx, dy);
      const rn = d / Math.max(1e-3, eye.irisRadius);

      if (rn >= 1.02 || rn <= 0.25) continue;
      if (!pointInPolygon(gx, gy, insetContour)) continue;

      const edgeDist = distToPolygonEdges(gx, gy, insetContour);
      const lidAlpha = smoothstep(0.0, 1.8, edgeDist);
      if (lidAlpha <= 0.01) continue;

      const idx = (py * bw + px) * 4;
      const origR = data[idx];
      const origG = data[idx + 1];
      const origB = data[idx + 2];
      const lum = 0.299 * origR + 0.587 * origG + 0.114 * origB;
      const sat = Math.max(origR, origG, origB) - Math.min(origR, origG, origB);

      // Protect specular catchlights & bright white sclera edges
      const catchlightKeep = 1.0 - smoothstep(138, 200, lum);
      const scleraRimGuard = rn > 0.78 && lum > 130 && sat < 26 ? 0.15 : 1.0;

      // Radial contact lens mask: crisp pupil opening + soft outer limbus
      const pupilFade = smoothstep(0.28, 0.41, rn);
      const outerFade = 1.0 - smoothstep(0.88, 1.02, rn);
      const alpha = effStrength * lidAlpha * pupilFade * outerFade * catchlightKeep * scleraRimGuard;
      if (alpha <= 0.01) continue;

      // Multi-zone contact color + radial stroma fibers
      const theta = Math.atan2(dy, dx);
      const fiber = sampleStroma(rn, theta);

      let targetR, targetG, targetB;
      if (rn < 0.54) {
        const t = smoothstep(0.36, 0.54, rn);
        targetR = palette.inner[0] * (1 - t) + palette.main[0] * t;
        targetG = palette.inner[1] * (1 - t) + palette.main[1] * t;
        targetB = palette.inner[2] * (1 - t) + palette.main[2] * t;
      } else if (rn < 0.84) {
        targetR = palette.main[0];
        targetG = palette.main[1];
        targetB = palette.main[2];
      } else {
        const t = smoothstep(0.82, 0.96, rn);
        targetR = palette.main[0] * (1 - t) + palette.limbal[0] * t;
        targetG = palette.main[1] * (1 - t) + palette.limbal[1] * t;
        targetB = palette.main[2] * (1 - t) + palette.limbal[2] * t;
      }

      // Modulate with stroma texture, underlying natural iris depth, and lid shadow
      const baseDepth = 0.54 + 0.56 * Math.max(0.08, Math.min(1.0, (lum - 12) / 82));
      const fiberGain = 1.0 + fiber * 0.42;
      const gain = baseDepth * fiberGain * lidShade;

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

export function renderIrisEffects(ctx, width, height, face, eyeState, isMirroredPhoto) {
  if (!face || face.faceOutOfFrame) return;
  const { rightEye, leftEye } = resolveSubjectEyes(face, isMirroredPhoto);

  if (eyeState.right.color !== 'original') {
    const palette = IRIS_PALETTE_MAP[eyeState.right.color];
    applySingleEyeContact(ctx, width, height, rightEye, palette, eyeState.right.strength);
  }
  if (eyeState.left.color !== 'original') {
    const palette = IRIS_PALETTE_MAP[eyeState.left.color];
    applySingleEyeContact(ctx, width, height, leftEye, palette, eyeState.left.strength);
  }
}
