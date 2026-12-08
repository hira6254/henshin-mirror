/**
 * Photorealistic hair recoloring and hair extension engine.
 * - Smooths MediaPipe Hair ImageSegmenter mask to eliminate jagged 256x256 edges.
 * - Uses FaceLandmarker face/brow/eye anti-bleed protection.
 * - Preserves natural glossy hair highlights ('angel ring') and strand micro-contrast.
 * - Renders back hair cleanly behind face/neck cutout and front temple wisps without covering facial features.
 */
import { HAIR_CANONICAL, HAIR_CURVE_MAP, HAIRSTYLE_MAP } from './config.js';

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function sampleCurve(curve, t) {
  const u = Math.max(0, Math.min(1, t));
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
};

export class HairEngine {
  constructor() {
    this.assets = new Map();
    this.dyedCache = new Map();
    this._protectCanvas = document.createElement('canvas');
    this._backLayerCanvas = document.createElement('canvas');
    this._smoothedMaskCache = null;
    this._smoothedMaskRef = null;
    this._preloadPromise = null;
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
   * 3x3 separable box smooth on raw 256x256 hair segmentation mask for feather-soft hairlines.
   */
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

  /**
   * Sample real natural hair curve while retaining realistic specular hair luster.
   */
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
        // Skip pale background or bright clothing bleed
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

    // Ensure glossy studio hair highlights aren't crushed on dark Japanese black/brown hair
    const highlight = [
      Math.min(185, Math.max(rawHigh[0], Math.round(mid[0] * 1.6 + 44))),
      Math.min(180, Math.max(rawHigh[1], Math.round(mid[1] * 1.6 + 40))),
      Math.min(176, Math.max(rawHigh[2], Math.round(mid[2] * 1.6 + 38))),
    ];
    return { shadow, mid, highlight, strength: 0.96 };
  }

  recolorOriginalHair(ctx, width, height, hairMask, face, colorId) {
    const curve = HAIR_CURVE_MAP[colorId];
    if (!curve || !hairMask || !face) return;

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

    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3];
      if (a === 0) continue;
      const lum = src[i];
      const t = Math.max(0, Math.min(1, (lum - asset.p10) / span));
      const [tr, tg, tb] = sampleCurve(curve, t);
      dst[i] = Math.round(tr);
      dst[i + 1] = Math.round(tg);
      dst[i + 2] = Math.round(tb);
      dst[i + 3] = a;
    }

    outCtx.putImageData(outImg, 0, 0);

    if (this.dyedCache.size > 40) {
      const firstKey = this.dyedCache.keys().next().value;
      this.dyedCache.delete(firstKey);
    }
    this.dyedCache.set(fullKey, outCanvas);
    return outCanvas;
  }

  _curveToCacheTag(colorId, curve) {
    if (colorId !== 'original') return colorId;
    const q = (arr) => arr.map((v) => Math.round(v / 8) * 8).join(',');
    return `orig:${q(curve.shadow)}:${q(curve.mid)}:${q(curve.highlight)}`;
  }

  renderHairExtension(ctx, width, height, face, styleId, colorId, naturalCurve) {
    if (!face || face.faceOutOfFrame || face.strongProfile || styleId === 'none') return;
    if (!this.assets.has(styleId)) return;

    const curve = colorId === 'original'
      ? (naturalCurve || DEFAULT_NATURAL_HAIR_CURVE)
      : HAIR_CURVE_MAP[colorId];
    if (!curve) return;

    const cacheTag = this._curveToCacheTag(colorId, curve);
    const backCanvas = this._getDyedLayerCanvas(styleId, 'back', curve, cacheTag);
    const frontCanvas = this._getDyedLayerCanvas(styleId, 'front', curve, cacheTag);
    if (!backCanvas || !frontCanvas) return;

    // Proportional similarity transform matching child & adult head proportions cleanly
    const scaleX = (face.faceW / HAIR_CANONICAL.faceW) * 1.01;
    const scaleY = (face.faceH / (HAIR_CANONICAL.chinY - HAIR_CANONICAL.hairlineY)) * 1.01;
    const scale = 0.52 * scaleX + 0.48 * scaleY;

    const applyTransform = (c) => {
      c.translate(face.eyeMid.x, face.eyeMid.y);
      c.rotate(face.rollRad);
      c.scale(scale, scale);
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

    // Carve out lower face (below upper forehead parting) + central neck cleanly without forehead arch notch or halo
    lctx.save();
    lctx.globalCompositeOperation = 'destination-out';
    const feather = Math.max(4, Math.round(face.faceW * 0.026));
    lctx.filter = `blur(${feather}px)`;
    lctx.fillStyle = '#000000';

    if (face.faceOval && face.faceOval.length >= 10) {
      const cx = face.eyeMid.x;
      const cy = (face.forehead.y + face.chin.y) * 0.5;
      // Start face cutout cleanly around upper eyebrow / lower forehead so natural wig parting stays intact
      const topSkipY = face.eyeMid.y - face.faceH * 0.22;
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

    // Carve out central neck column cleanly matching anatomical neck width
    lctx.save();
    lctx.translate(face.chin.x, face.chin.y);
    lctx.rotate(face.rollRad);
    const neckHalfTop = face.faceW * 0.25;
    const neckHalfBot = face.faceW * 0.33;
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

    ctx.drawImage(layer, 0, 0);

    // Subtle front face-framing wisps
    ctx.save();
    ctx.globalAlpha = 0.86;
    applyTransform(ctx);
    ctx.drawImage(frontCanvas, 0, 0);
    ctx.restore();
  }
}
