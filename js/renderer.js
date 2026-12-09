/**
 * Shared composite renderer for live camera preview, photo preview, and PNG export.
 * Passes real-time scene lighting & live smoothing flags consistently across hair and iris engines,
 * while performing final horizontal mirror flip ONCE at final output blit.
 */
import { renderIrisEffects, resetIrisSmoothing, resolveSubjectEyes } from './iris-engine.js?v=2';

export class CompositeRenderer {
  constructor(hairEngine) {
    this.hairEngine = hairEngine;
    this._workCanvas = document.createElement('canvas');
    this._cachedNaturalCurve = null;
    this._naturalCurveTs = 0;
  }

  invalidateCache() {
    this._cachedNaturalCurve = null;
    this._naturalCurveTs = 0;
    this.hairEngine.resetLiveSmoothing();
    resetIrisSmoothing();
  }

  renderComposite(targetCanvas, source, width, height, detection, state, options = {}) {
    if (!targetCanvas || !source || !width || !height) return;

    const {
      mirrorHorizontal = false,
      isMirroredPhoto = false,
      includeGuides = false,
      guideTarget = null,
      guideAlpha = 0,
      isLive = false,
    } = options;

    if (targetCanvas.width !== width || targetCanvas.height !== height) {
      targetCanvas.width = width;
      targetCanvas.height = height;
    }

    const work = this._workCanvas;
    if (work.width !== width || work.height !== height) {
      work.width = width;
      work.height = height;
    }

    const wctx = work.getContext('2d', { willReadFrequently: true });
    wctx.clearRect(0, 0, width, height);
    wctx.drawImage(source, 0, 0, width, height);

    const face = detection?.face || null;
    const hairMask = detection?.hairMask || null;

    if (face && !face.faceOutOfFrame) {
      const wantsStyle = state.hairStyle !== 'none';
      const wantsDye = state.hairColor !== 'original';

      let srcData = null;
      let lighting = null;
      if (wantsStyle || wantsDye) {
        srcData = wctx.getImageData(0, 0, width, height);
        lighting = this.hairEngine.estimateSceneLighting(srcData, width, height, face, isLive);
      }

      let naturalCurve = null;
      if (wantsStyle && !wantsDye && hairMask) {
        const now = performance.now();
        if (!isLive || !this._cachedNaturalCurve || now - this._naturalCurveTs > 700) {
          this._cachedNaturalCurve = this.hairEngine.sampleNaturalHairCurve(
            srcData,
            width,
            height,
            hairMask,
            face
          );
          this._naturalCurveTs = now;
        }
        naturalCurve = this._cachedNaturalCurve;
      }

      if (wantsDye && hairMask) {
        this.hairEngine.recolorOriginalHair(wctx, width, height, hairMask, face, state.hairColor, lighting);
      }

      if (wantsStyle) {
        this.hairEngine.renderHairExtension(
          wctx,
          width,
          height,
          face,
          state.hairStyle,
          state.hairColor,
          naturalCurve,
          lighting,
          isLive
        );
      }

      renderIrisEffects(wctx, width, height, face, state.eyes, isMirroredPhoto, {
        eyeFinish: state.eyeFinish || 'natural',
        isLive,
      });
    } else if (isLive) {
      this.hairEngine.resetLiveSmoothing();
      resetIrisSmoothing();
    }

    const octx = targetCanvas.getContext('2d');
    octx.clearRect(0, 0, width, height);
    octx.save();
    if (mirrorHorizontal) {
      octx.translate(width, 0);
      octx.scale(-1, 1);
    }
    octx.drawImage(work, 0, 0, width, height);
    octx.restore();

    if (includeGuides && guideAlpha > 0.02 && (guideTarget === 'right' || guideTarget === 'left') && face && !face.faceOutOfFrame) {
      const { rightEye, leftEye } = resolveSubjectEyes(face, isMirroredPhoto);
      const targetEye = guideTarget === 'right' ? rightEye : leftEye;
      if (targetEye && !targetEye.outOfBounds) {
        this._drawEyeGuide(octx, width, height, targetEye, guideTarget, mirrorHorizontal, guideAlpha);
      }
    }
  }

  _drawEyeGuide(ctx, width, height, eye, which, mirrorHorizontal, alpha) {
    const gx = mirrorHorizontal ? width - eye.cx : eye.cx;
    const gy = eye.cy;
    const r = Math.max(18, eye.irisRadius * 1.9);

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.strokeStyle = '#ff5b7f';
    ctx.lineWidth = Math.max(2.5, width * 0.005);
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.arc(gx, gy, r, 0, Math.PI * 2);
    ctx.stroke();

    const label = which === 'right' ? 'みぎめ' : 'ひだりめ';
    const fontSize = Math.max(13, Math.round(width * 0.026));
    ctx.font = `700 ${fontSize}px system-ui, -apple-system, "Hiragino Kaku Gothic ProN", "Noto Sans JP", sans-serif`;
    const metrics = ctx.measureText(label);
    const padX = 10;
    const boxW = metrics.width + padX * 2;
    const boxH = fontSize + 10;
    const bx = Math.max(6, Math.min(width - boxW - 6, gx - boxW * 0.5));
    const by = Math.max(6, gy - r - boxH - 8);

    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255, 91, 127, 0.92)';
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, boxH, 999);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(label, bx + boxW * 0.5, by + boxH * 0.5 + 0.5);
    ctx.restore();
  }

  exportPngBlob(source, width, height, detection, state, { mirrorHorizontal = false, isMirroredPhoto = false } = {}) {
    const exportCanvas = document.createElement('canvas');
    this.renderComposite(exportCanvas, source, width, height, detection, state, {
      mirrorHorizontal,
      isMirroredPhoto,
      includeGuides: false,
      isLive: false,
    });
    return new Promise((resolve, reject) => {
      exportCanvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('PNG encode failed'));
      }, 'image/png');
    });
  }
}
