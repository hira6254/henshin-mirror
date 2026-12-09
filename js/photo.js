/**
 * Local photo loader supporting JPEG / PNG / WebP with EXIF orientation preservation,
 * deterministic ObjectURL cleanup, and explicit PHOTO_DECODE_FAILED classification.
 */

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_EXT_RE = /\.(jpe?g|png|webp)$/i;
const MAX_DISPLAY_DIM = 1440;

export class PhotoController {
  constructor() {
    this.currentCanvas = null;
    this.width = 0;
    this.height = 0;
    this._activeObjectUrl = null;
  }

  hasPhoto() {
    return Boolean(this.currentCanvas && this.width > 0 && this.height > 0);
  }

  _revokeUrl() {
    if (this._activeObjectUrl) {
      URL.revokeObjectURL(this._activeObjectUrl);
      this._activeObjectUrl = null;
    }
  }

  clear() {
    this._revokeUrl();
    this.currentCanvas = null;
    this.width = 0;
    this.height = 0;
  }

  async loadFile(file) {
    if (!file) {
      const err = new Error('ファイルが選択されていません');
      err.code = 'PHOTO_DECODE_FAILED';
      throw err;
    }

    const typeOk = ALLOWED_TYPES.has(file.type) || ALLOWED_EXT_RE.test(file.name || '');
    if (!typeOk) {
      const err = new Error('JPEG・PNG・WebPのしゃしんをえらんでね');
      err.code = 'PHOTO_DECODE_FAILED';
      throw err;
    }

    // Release any previous ObjectURL before loading new image
    this._revokeUrl();

    let drawable = null;
    let shouldCloseBitmap = false;
    let width = 0;
    let height = 0;

    try {
      if (typeof createImageBitmap === 'function') {
        try {
          drawable = await createImageBitmap(file, { imageOrientation: 'from-image' });
          shouldCloseBitmap = true;
          width = drawable.width;
          height = drawable.height;
        } catch {
          drawable = null;
        }
      }

      if (!drawable) {
        const objUrl = URL.createObjectURL(file);
        this._activeObjectUrl = objUrl;
        drawable = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error('Image element decode failed'));
          img.src = objUrl;
        });
        width = drawable.naturalWidth || drawable.width;
        height = drawable.naturalHeight || drawable.height;
      }

      if (!width || !height) {
        throw new Error('Empty image dimensions');
      }

      // Scale down excessively large mobile camera photos cleanly while keeping upright EXIF orientation
      const maxSide = Math.max(width, height);
      const scale = maxSide > MAX_DISPLAY_DIM ? MAX_DISPLAY_DIM / maxSide : 1;
      const outW = Math.max(2, Math.round(width * scale));
      const outH = Math.max(2, Math.round(height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(drawable, 0, 0, outW, outH);

      this.currentCanvas = canvas;
      this.width = outW;
      this.height = outH;
      return { canvas, width: outW, height: outH };
    } catch (rawErr) {
      const err = new Error(rawErr?.message || 'しゃしんをひらけませんでした');
      err.code = 'PHOTO_DECODE_FAILED';
      throw err;
    } finally {
      if (shouldCloseBitmap && drawable && typeof drawable.close === 'function') {
        drawable.close();
      }
      this._revokeUrl();
    }
  }
}
