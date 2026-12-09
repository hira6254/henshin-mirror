/**
 * Photorealistic hair recoloring & hair extension engine (v2).
 * - Estimates real-time indoor/outdoor lighting (exposure + color temperature) from skin/face pixels
 *   and adapts both dyed original hair and added hair assets seamlessly.
 * - Casts soft contact shadows (multiply) onto forehead/temples/shoulders ONLY (masked against background wall).
 * - Adds subtle root depth gradient, live EMA pose smoothing, and resolution-matched softness.
 */
import { HAIR_CANONICAL, HAIR_CURVE_MAP, HAIRSTYLE_MAP } from './config.js?v=2';

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function sampleCurve(curve, t) {
  const u = clamp(t, 0, 1);
  if (u < 0.5) {
    const k = u * 2.0;
    return [
      curve.shadow[0] * (1 - k) + curve.mid[0] * k,
      curve.shadow[1] * (1 - k) + curve.mid[1] * k,
      curve.shadow[2] * (1 - k) + curve.mid[2] * k,
    ];
  }
  const k = (u - 0.5) * 2.0;
  return [
    curve.mid[0] * (1 - k) + curve.highlight[0] * k,
    curve.mid[1] * (1 - k) + curve.highlight[1] * k,
    curve.mid[2] * (1 - k) + curve.highlight[2] * k,
  ];
}

const DEFAULT_NATURAL_HAIR_CURVE = {
  shadow: [16, 15, 14],
  mid: [42, 36, 33],
  highlight: [112, 98, 90],
  strength: 0.95,
  rootDarkness: 0.14,
};

const NEUTRAL_LIGHTING = {
  exposure: 1.0,
  tint: [1.0, 1.0, 1.0],
};

export class HairEngine {
  constructor() {
    this.assets = new Map();
    this.dyedCache = new Map();
    this._protectCanvas = document.createElement('canvas');
    this._backLayerCanvas = document.createElement('canvas');
    this._shadowCanvas = document.createElement('canvas');
    this._personMaskCanvas = document.createElement('canvas');
    this._smoothedMaskCache = null;
    this._smoothedMaskRef = null;
    this._livePose = null;
    this._liveLighting = null;
    this._preloadPromise = null;
  }

  resetLiveSmoothing() {
    this._livePose = null;
    this._liveLighting = null;
  }

  async preload() {
    if (this._preloadPromise) return this._preloadPromise;
    this._preloadPromise = (async () => {
      const entries = Object.values(HAIRSTYLE_MAP).filter((h) => h.backUrl && h.frontUrl);
      await Promise.all(
        entries.map(async (style) => {
          const [backImg, frontImg] = await Promise.all([
            this._loadImage(style.backUrl),
            this._loadImage(style.frontUrl),
          ]);
          const backData = this._extractImageData(backImg);
          const frontData = this._extractImageData(frontImg);
          const { p10, p90 } = this._measureLuminanceRange(backData.data);
          this.assets.set(style.id, {
            backImg,
            frontImg,
            backData,
            frontData,
            p10,
            p90,
          });
        })
      );
    })();
    return this._preloadPromise;
  }

  _loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load hair asset: ${url}`));
      img.src = url;
    });
  }

  _extractImageData(img) {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || img.width;
    c.height = img.naturalHeight || img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    return ctx.getImageData(0, 0, c.width, c.height);
  }

  _measureLuminanceRange(rgba) {
    const hist = new Uint32Array(256);
    let total = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i + 3] > 140) {
        hist[rgba[i]]++;
        total++;
      }
    }
    if (total < 100) return { p10: 40, p90: 132 };
    const t10 = total * 0.10;
    const t90 = total * 0.90;
    let acc = 0;
    let p10 = 40;
    let p90 = 132;
    let got10 = false;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (!got10 && acc >= t10) {
        p10 = v;
        got10 = true;
      }
      if (acc >= t90) {
        p90 = v;
        break;
      }
    }
    return { p10, p90: Math.max(p10 + 40, p90) };
  }

  /**
   * Estimate ambient room exposure and color temperature from forehead/cheek skin pixels.
   */
  estimateSceneLighting(srcImageData, width, height, face, isLive = false) {
    if (!srcImageData || !face) return NEUTRAL_LIGHTING;
    const data = srcImageData.data;

    // Sample box on cheeks & nose bridge (below brows, above mouth)
    const cx = face.eyeMid.x;
    const cy = face.eyeMid.y + face.faceH * 0.18;
    const rx = face.faceW * 0.24;
    const ry = face.faceH * 0.15;

    const x0 = Math.max(0, Math.floor(cx - rx));
    const x1 = Math.min(width - 1, Math.ceil(cx + rx));
    const y0 = Math.max(0, Math.floor(cy - ry));
    const y1 = Math.min(height - 1, Math.ceil(cy + ry));

    let sr = 0, sg = 0, sb = 0, cnt = 0;
    const step = Math.max(2, Math.floor(rx / 12));
    for (let y = y0; y <= y1; y += step) {
      for (let x = x0; x <= x1; x += step) {
        const off = (y * width + x) * 4;
        const r = data[off];
        const g = data[off + 1];
        const b = data[off + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum > 45 && lum < 235) {
          sr += r;
          sg += g;
          sb += b;
          cnt++;
        }
      }
    }

    if (cnt < 8) return NEUTRAL_LIGHTING;

    const mr = sr / cnt;
    const mg = sg / cnt;
    const mb = sb / cnt;
    const skinLum = 0.299 * mr + 0.587 * mg + 0.114 * mb;

    const exposure = clamp(skinLum / 158, 0.58, 1.16);
    // Neutral sunlit skin RGB balance ~ [1.10, 0.96, 0.86] relative to luminance
    const rNorm = mr / Math.max(1, skinLum);
    const gNorm = mg / Math.max(1, skinLum);
    const bNorm = mb / Math.max(1, skinLum);
    const rawTint = [
      clamp(1.0 + (rNorm / 1.10 - 1.0) * 0.45, 0.86, 1.14),
      clamp(1.0 + (gNorm / 0.96 - 1.0) * 0.45, 0.88, 1.12),
      clamp(1.0 + (bNorm / 0.86 - 1.0) * 0.45, 0.84, 1.16),
    ];

    if (!isLive || !this._liveLighting) {
      const res = { exposure, tint: rawTint };
      if (isLive) this._liveLighting = res;
      return res;
    }

    const alpha = 0.25;
    const smoothed = {
      exposure: this._liveLighting.exposure * (1 - alpha) + exposure * alpha,
      tint: [
        this._liveLighting.tint[0] * (1 - alpha) + rawTint[0] * alpha,
        this._liveLighting.tint[1] * (1 - alpha) + rawTint[1] * alpha,
        this._liveLighting.tint[2] * (1 - alpha) + rawTint[2] * alpha,
      ],
    };
    this._liveLighting = smoothed;
    return smoothed;
  }

  _getSmoothedMask(hairMask) {
    if (!hairMask) return null;
    if (this._smoothedMaskRef === hairMask.data && this._smoothedMaskCache) {
      return this._smoothedMaskCache;
    }
    const { width: w, height: h, data: src } = hairMask;
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);

    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const xm = x > 0 ? x - 1 : 0;
        const xp = x < w - 1 ? x + 1 : w - 1;
        tmp[row + x] = (src[row + xm] + src[row + x] * 2 + src[row + xp]) * 0.25;
      }
    }
    for (let y = 0; y < h; y++) {
      const ym = (y > 0 ? y - 1 : 0) * w;
      const y0 = y * w;
      const yp = (y < h - 1 ? y + 1 : h - 1) * w;
      for (let x = 0; x < w; x++) {
        out[y0 + x] = (tmp[ym + x] + tmp[y0 + x] * 2 + tmp[yp + x]) * 0.25;
      }
    }

    this._smoothedMaskRef = hairMask.data;
    this._smoothedMaskCache = { width: w, height: h, data: out };
    return this._smoothedMaskCache;
  }

  _buildProtectionMask(width, height, face) {
    const c = this._protectCanvas;
    if (c.width !== width || c.height !== height) {
      c.width = width;
      c.height = height;
    }
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, width, height);
    if (!face) return null;

    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#ffffff';
    const feather = Math.max(4, Math.round(face.faceW * 0.036));
    ctx.filter = `blur(${feather}px)`;

    if (face.faceOval && face.faceOval.length >= 10) {
      const topLimitY = face.forehead.y + face.faceH * 0.14;
      ctx.beginPath();
      face.faceOval.forEach((pt, idx) => {
        const py = Math.max(pt.y, topLimitY);
        if (idx === 0) ctx.moveTo(pt.x, py);
        else ctx.lineTo(pt.x, py);
      });
      ctx.closePath();
      ctx.fill();
    }

    const browWidth = Math.max(6, face.faceW * 0.065);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = browWidth;
    for (const brow of [face.rightBrow, face.leftBrow]) {
      if (brow && brow.length > 1) {
        ctx.beginPath();
        brow.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
        ctx.stroke();
      }
    }
    for (const eye of [face.rawRightEye, face.rawLeftEye]) {
      if (eye && eye.contour && eye.contour.length > 2) {
        ctx.beginPath();
        eye.contour.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
        ctx.closePath();
        ctx.fill();
      }
    }

    ctx.restore();
    return ctx.getImageData(0, 0, width, height).data;
  }

  _sampleHairMaskBilinear(hairMask, nx, ny) {
    const mw = hairMask.width;
    const mh = hairMask.height;
    const fx = Math.max(0, Math.min(mw - 1.001, nx * (mw - 1)));
    const fy = Math.max(0, Math.min(mh - 1.001, ny * (mh - 1)));
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(mw - 1, x0 + 1);
    const y1 = Math.min(mh - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;

    const d = hairMask.data;
    const v00 = d[y0 * mw + x0];
    const v10 = d[y0 * mw + x1];
    const v01 = d[y1 * mw + x0];
    const v11 = d[y1 * mw + x1];

    const top = v00 + (v10 - v00) * tx;
    const bot = v01 + (v11 - v01) * tx;
    return top + (bot - top) * ty;
  }

  sampleNaturalHairCurve(srcImageData, width, height, hairMask, face) {
    if (!hairMask || !srcImageData) return DEFAULT_NATURAL_HAIR_CURVE;
    const smoothMask = this._getSmoothedMask(hairMask);
    const protData = this._buildProtectionMask(width, height, face);
    const px = srcImageData.data;

    const samples = [];
    const maxSampleY = face ? Math.min(height, Math.round(face.chin.y + face.faceH * 0.22)) : height;
    const step = Math.max(2, Math.floor(Math.min(width, height) / 140));
    for (let y = 0; y < maxSampleY; y += step) {
      const ny = y / Math.max(1, height - 1);
      for (let x = 0; x < width; x += step) {
        const nx = x / Math.max(1, width - 1);
        const conf = this._sampleHairMaskBilinear(smoothMask, nx, ny);
        if (conf < 0.78) continue;
        const off = (y * width + x) * 4;
        if (protData && protData[off + 3] > 50) continue;
        const r = px[off];
        const g = px[off + 1];
        const b = px[off + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum > 185) continue;
        samples.push({ lum, r, g, b });
      }
    }

    if (samples.length < 30) {
      return DEFAULT_NATURAL_HAIR_CURVE;
    }

    samples.sort((a, b) => a.lum - b.lum);
    const avgSlice = (fromRatio, toRatio) => {
      const s = Math.floor(samples.length * fromRatio);
      const e = Math.max(s + 1, Math.floor(samples.length * toRatio));
      let sr = 0, sg = 0, sb = 0;
      for (let i = s; i < e; i++) {
        sr += samples[i].r;
        sg += samples[i].g;
        sb += samples[i].b;
      }
      const n = e - s;
      return [Math.round(sr / n), Math.round(sg / n), Math.round(sb / n)];
    };

    const shadow = avgSlice(0.08, 0.24);
    const mid = avgSlice(0.42, 0.60);
    const rawHigh = avgSlice(0.80, 0.94);

    const highlight = [
      Math.min(185, Math.max(rawHigh[0], Math.round(mid[0] * 1.55 + 38))),
      Math.min(180, Math.max(rawHigh[1], Math.round(mid[1] * 1.55 + 36))),
      Math.min(176, Math.max(rawHigh[2], Math.round(mid[2] * 1.55 + 34))),
    ];
    return { shadow, mid, highlight, strength: 0.96, rootDarkness: 0.12 };
  }

  _adaptCurveToLighting(curve, lighting) {
    if (!curve) return null;
    const exp = lighting?.exposure ?? 1.0;
    const tint = lighting?.tint ?? [1, 1, 1];
    const scaleTriplet = (rgb) => [
      clamp(Math.round(rgb[0] * exp * tint[0]), 6, 244),
      clamp(Math.round(rgb[1] * exp * tint[1]), 6, 244),
      clamp(Math.round(rgb[2] * exp * tint[2]), 6, 244),
    ];
    return {
      shadow: scaleTriplet(curve.shadow),
      mid: scaleTriplet(curve.mid),
      highlight: scaleTriplet(curve.highlight),
      strength: curve.strength,
      rootDarkness: curve.rootDarkness ?? 0.16,
    };
  }

  recolorOriginalHair(ctx, width, height, hairMask, face, colorId, lighting = NEUTRAL_LIGHTING) {
    const rawCurve = HAIR_CURVE_MAP[colorId];
    if (!rawCurve || !hairMask || !face) return;

    const curve = this._adaptCurveToLighting(rawCurve, lighting);
    const smoothMask = this._getSmoothedMask(hairMask);
    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;
    const protData = this._buildProtectionMask(width, height, face);

    const hist = new Uint32Array(256);
    let hairCount = 0;
    const stride = width * height > 350000 ? 2 : 1;

    for (let y = 0; y < height; y += stride) {
      const ny = y / Math.max(1, height - 1);
      for (let x = 0; x < width; x += stride) {
        const nx = x / Math.max(1, width - 1);
        const conf = this._sampleHairMaskBilinear(smoothMask, nx, ny);
        if (conf < 0.60) continue;
        const off = (y * width + x) * 4;
        if (protData && protData[off + 3] > 60) continue;
        const lum = Math.round(0.299 * data[off] + 0.587 * data[off + 1] + 0.114 * data[off + 2]);
        hist[Math.max(0, Math.min(255, lum))]++;
        hairCount++;
      }
    }

    if (hairCount < 40) return;

    const t12 = hairCount * 0.12;
    const t90 = hairCount * 0.90;
    let acc = 0;
    let p12 = 24;
    let p90 = 120;
    let got12 = false;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (!got12 && acc >= t12) {
        p12 = v;
        got12 = true;
      }
      if (acc >= t90) {
        p90 = v;
        break;
      }
    }
    const span = Math.max(46, p90 - p12);

    for (let y = 0; y < height; y++) {
      const ny = y / Math.max(1, height - 1);
      for (let x = 0; x < width; x++) {
        const nx = x / Math.max(1, width - 1);
        const conf = this._sampleHairMaskBilinear(smoothMask, nx, ny);
        if (conf <= 0.28) continue;

        const off = (y * width + x) * 4;
        const prot = protData ? protData[off + 3] / 255 : 0;
        if (prot >= 0.96) continue;

        const r = data[off];
        const g = data[off + 1];
        const b = data[off + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;

        const warmSkin = r > g + 12 && g > b + 5 && lum > 128;
        const skinGuard = warmSkin && conf < 0.78 ? 0.18 : 1.0;

        const maskAlpha = smoothstep(0.28, 0.78, conf) * (1.0 - prot) * skinGuard * curve.strength;
        if (maskAlpha <= 0.01) continue;

        const t = Math.max(0, Math.min(1, (lum - p12) / span));
        const [tr, tg, tb] = sampleCurve(curve, t);

        data[off] = Math.round(r * (1 - maskAlpha) + tr * maskAlpha);
        data[off + 1] = Math.round(g * (1 - maskAlpha) + tg * maskAlpha);
        data[off + 2] = Math.round(b * (1 - maskAlpha) + tb * maskAlpha);
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }

  _getDyedLayerCanvas(styleId, layerKey, curve, cacheTag) {
    const asset = this.assets.get(styleId);
    if (!asset) return null;

    const fullKey = `${styleId}:${layerKey}:${cacheTag}`;
    if (this.dyedCache.has(fullKey)) {
      return this.dyedCache.get(fullKey);
    }

    const srcData = layerKey === 'back' ? asset.backData : asset.frontData;
    const w = srcData.width;
    const h = srcData.height;
    const outCanvas = document.createElement('canvas');
    outCanvas.width = w;
    outCanvas.height = h;
    const outCtx = outCanvas.getContext('2d');
    const outImg = outCtx.createImageData(w, h);

    const src = srcData.data;
    const dst = outImg.data;
    const span = Math.max(40, asset.p90 - asset.p10);
    const rootDark = curve.rootDarkness ?? 0.16;

    // Natural root shadow near crown parting (y around 110..240)
    const rootTopY = 105;
    const rootBotY = 235;

    for (let y = 0; y < h; y++) {
      const rootFactor = 1.0 - rootDark * (1.0 - smoothstep(rootTopY, rootBotY, y));
      const rowOff = y * w * 4;
      for (let x = 0; x < w; x++) {
        const i = rowOff + x * 4;
        const a = src[i + 3];
        if (a === 0) continue;
        const lum = src[i];
        const t = clamp((lum - asset.p10) / span, 0, 1);
        const [tr, tg, tb] = sampleCurve(curve, t);
        dst[i] = Math.round(tr * rootFactor);
        dst[i + 1] = Math.round(tg * rootFactor);
        dst[i + 2] = Math.round(tb * rootFactor);
        dst[i + 3] = a;
      }
    }

    outCtx.putImageData(outImg, 0, 0);

    if (this.dyedCache.size > 48) {
      const firstKey = this.dyedCache.keys().next().value;
      this.dyedCache.delete(firstKey);
    }
    this.dyedCache.set(fullKey, outCanvas);
    return outCanvas;
  }

  _curveToCacheTag(colorId, curve, lighting) {
    const q = (arr) => arr.map((v) => Math.round(v / 8) * 8).join(',');
    const expQ = Math.round((lighting?.exposure ?? 1) * 20);
    const tintQ = (lighting?.tint ?? [1, 1, 1]).map((v) => Math.round(v * 20)).join(',');
    if (colorId !== 'original') return `${colorId}:e${expQ}:t${tintQ}`;
    return `orig:${q(curve.shadow)}:${q(curve.mid)}:${q(curve.highlight)}`;
  }

  _smoothHeadPose(face, style, isLive) {
    const baseScaleX = (face.faceW / HAIR_CANONICAL.faceW) * 1.01 * (style.scaleBias ?? 1.0);
    const baseScaleY = (face.faceH / (HAIR_CANONICAL.chinY - HAIR_CANONICAL.hairlineY)) * 1.01 * (style.scaleBias ?? 1.0);
    const scale = 0.52 * baseScaleX + 0.48 * baseScaleY;
    const rawPose = {
      x: face.eyeMid.x + face.yawRatio * face.faceW * 0.04,
      y: face.eyeMid.y + (style.yOffsetBias ?? 0) * scale,
      roll: face.rollRad,
      scaleX: scale * (1.0 - Math.abs(face.yawRatio) * 0.14),
      scaleY: scale,
    };

    if (!isLive || !this._livePose) {
      if (isLive) this._livePose = rawPose;
      return rawPose;
    }

    const jump = Math.hypot(rawPose.x - this._livePose.x, rawPose.y - this._livePose.y);
    if (jump > face.faceW * 0.35) {
      this._livePose = rawPose;
      return rawPose;
    }

    const alpha = 0.50;
    const next = {
      x: this._livePose.x * (1 - alpha) + rawPose.x * alpha,
      y: this._livePose.y * (1 - alpha) + rawPose.y * alpha,
      roll: this._livePose.roll * (1 - alpha) + rawPose.roll * alpha,
      scaleX: this._livePose.scaleX * (1 - alpha) + rawPose.scaleX * alpha,
      scaleY: this._livePose.scaleY * (1 - alpha) + rawPose.scaleY * alpha,
    };
    this._livePose = next;
    return next;
  }

  /**
   * Render soft contact shadow onto forehead, temples, neck, and shoulders ONLY (never on wall background).
   */
  _drawContactShadow(ctx, width, height, face, frontCanvas, applyTransform) {
    const sh = this._shadowCanvas;
    const pm = this._personMaskCanvas;
    if (sh.width !== width || sh.height !== height) {
      sh.width = width;
      sh.height = height;
      pm.width = width;
      pm.height = height;
    }

    const sctx = sh.getContext('2d');
    sctx.clearRect(0, 0, width, height);
    sctx.save();
    const dropY = Math.max(2, face.faceH * 0.022);
    const blurPx = Math.max(4, Math.round(face.faceW * 0.032));
    sctx.filter = `brightness(0) blur(${blurPx}px)`;
    sctx.translate(0, dropY);
    applyTransform(sctx);
    sctx.drawImage(frontCanvas, 0, 0);
    sctx.restore();

    // Build person-only receiving mask (face oval + neck/shoulders) so shadow NEVER falls on background wall
    const pctx = pm.getContext('2d');
    pctx.clearRect(0, 0, width, height);
    pctx.fillStyle = '#000000';
    if (face.faceOval && face.faceOval.length >= 10) {
      pctx.beginPath();
      face.faceOval.forEach((pt, idx) => (idx === 0 ? pctx.moveTo(pt.x, pt.y) : pctx.lineTo(pt.x, pt.y)));
      pctx.closePath();
      pctx.fill();
    }
    pctx.save();
    pctx.translate(face.chin.x, face.chin.y);
    pctx.rotate(face.rollRad);
    pctx.beginPath();
    pctx.moveTo(-face.faceW * 0.35, -face.faceH * 0.1);
    pctx.lineTo(face.faceW * 0.35, -face.faceH * 0.1);
    pctx.lineTo(face.faceW * 0.95, face.faceH * 1.4);
    pctx.lineTo(-face.faceW * 0.95, face.faceH * 1.4);
    pctx.closePath();
    pctx.fill();
    pctx.restore();

    sctx.save();
    sctx.globalCompositeOperation = 'destination-in';
    sctx.drawImage(pm, 0, 0);
    sctx.restore();

    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = 0.22;
    ctx.drawImage(sh, 0, 0);
    ctx.restore();
  }

  renderHairExtension(ctx, width, height, face, styleId, colorId, naturalCurve, lighting = NEUTRAL_LIGHTING, isLive = false) {
    if (!face || face.faceOutOfFrame || face.strongProfile || styleId === 'none') {
      if (isLive) this._livePose = null;
      return;
    }
    const style = HAIRSTYLE_MAP[styleId];
    if (!style || !this.assets.has(styleId)) return;

    const curve = colorId === 'original'
      ? (naturalCurve || DEFAULT_NATURAL_HAIR_CURVE)
      : this._adaptCurveToLighting(HAIR_CURVE_MAP[colorId], lighting);
    if (!curve) return;

    const cacheTag = this._curveToCacheTag(colorId, curve, colorId === 'original' ? NEUTRAL_LIGHTING : lighting);
    const backCanvas = this._getDyedLayerCanvas(styleId, 'back', curve, cacheTag);
    const frontCanvas = this._getDyedLayerCanvas(styleId, 'front', curve, cacheTag);
    if (!backCanvas || !frontCanvas) return;

    const pose = this._smoothHeadPose(face, style, isLive);

    const applyTransform = (c) => {
      c.translate(pose.x, pose.y);
      c.rotate(pose.roll);
      c.scale(pose.scaleX, pose.scaleY);
      c.translate(-HAIR_CANONICAL.cx, -HAIR_CANONICAL.eyeY);
    };

    const layer = this._backLayerCanvas;
    if (layer.width !== width || layer.height !== height) {
      layer.width = width;
      layer.height = height;
    }
    const lctx = layer.getContext('2d');
    lctx.clearRect(0, 0, width, height);

    lctx.save();
    applyTransform(lctx);
    lctx.drawImage(backCanvas, 0, 0);
    lctx.restore();

    // Carve out lower face & central neck cleanly (for bangs styles, carve below eyebrow line)
    lctx.save();
    lctx.globalCompositeOperation = 'destination-out';
    const feather = Math.max(3, Math.round(face.faceW * 0.018));
    lctx.filter = `blur(${feather}px)`;
    lctx.fillStyle = '#000000';

    if (face.faceOval && face.faceOval.length >= 10) {
      const cx = face.eyeMid.x;
      const cy = (face.forehead.y + face.chin.y) * 0.5;
      const topSkipY = style.hasBangs
        ? face.eyeMid.y - face.faceH * 0.14
        : face.eyeMid.y - face.faceH * 0.22;
      lctx.beginPath();
      face.faceOval.forEach((pt, idx) => {
        const px = cx + (pt.x - cx) * 0.94;
        const py = Math.max(topSkipY, cy + (pt.y - cy) * 0.97);
        if (idx === 0) lctx.moveTo(px, py);
        else lctx.lineTo(px, py);
      });
      lctx.closePath();
      lctx.fill();
    }

    lctx.save();
    lctx.translate(face.chin.x, face.chin.y);
    lctx.rotate(face.rollRad);
    const neckHalfTop = face.faceW * 0.23;
    const neckHalfBot = face.faceW * 0.31;
    const neckDepth = face.faceH * 1.45;
    lctx.beginPath();
    lctx.moveTo(-neckHalfTop, -face.faceH * 0.14);
    lctx.lineTo(neckHalfTop, -face.faceH * 0.14);
    lctx.lineTo(neckHalfBot, neckDepth);
    lctx.lineTo(-neckHalfBot, neckDepth);
    lctx.closePath();
    lctx.fill();
    lctx.restore();
    lctx.restore();

    // Match webcam optical softness on lower-res streams so hair doesn't look hyper-sharp over soft skin
    ctx.save();
    if (width <= 720) {
      ctx.filter = 'blur(0.45px)';
    }
    ctx.drawImage(layer, 0, 0);
    ctx.restore();

    // Soft contact shadow onto forehead/temples/shoulders ONLY
    this._drawContactShadow(ctx, width, height, face, frontCanvas, applyTransform);

    // Draw bangs & front temple wisps cleanly over forehead/temples
    ctx.save();
    if (width <= 720) {
      ctx.filter = 'blur(0.4px)';
    }
    ctx.globalAlpha = style.hasBangs ? 0.95 : 0.86;
    applyTransform(ctx);
    ctx.drawImage(frontCanvas, 0, 0);
    ctx.restore();
  }
}
