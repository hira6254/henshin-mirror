/**
 * Front-camera manager with explicit user-action-only request, audio=false,
 * full track release on stop/page-leave, and clear error classification.
 */

export function isEmbeddedContext() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isSecureCameraContext() {
  return Boolean(window.isSecureContext);
}

export class CameraController {
  constructor(videoElement) {
    this.video = videoElement;
    this.stream = null;
    this.active = false;
  }

  isActive() {
    return this.active && Boolean(this.stream);
  }

  getTrackStates() {
    if (!this.stream) return [];
    return this.stream.getTracks().map((t) => ({
      kind: t.kind,
      readyState: t.readyState,
      label: t.label,
    }));
  }

  async start() {
    // Stop any previous stream first
    this.stop();

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      const err = new Error('このブラウザではカメラが使えません');
      err.code = isSecureCameraContext() ? 'CAMERA_UNAVAILABLE' : 'CAMERA_DENIED';
      throw err;
    }

    let stream;
    try {
      // Strictly NO audio permission requested
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 960 },
        },
        audio: false,
      });
    } catch (rawErr) {
      const name = rawErr?.name || '';
      const wrapped = new Error(rawErr?.message || 'Camera access error');
      if (
        name === 'NotAllowedError' ||
        name === 'PermissionDeniedError' ||
        name === 'SecurityError'
      ) {
        wrapped.code = 'CAMERA_DENIED';
        wrapped.embedded = isEmbeddedContext();
        wrapped.insecure = !isSecureCameraContext();
      } else {
        wrapped.code = 'CAMERA_UNAVAILABLE';
      }
      throw wrapped;
    }

    this.stream = stream;
    this.video.srcObject = stream;
    this.video.muted = true;
    this.video.playsInline = true;

    try {
      await new Promise((resolve, reject) => {
        const onReady = () => {
          cleanup();
          resolve();
        };
        const onErr = (e) => {
          cleanup();
          reject(e);
        };
        const cleanup = () => {
          this.video.removeEventListener('loadeddata', onReady);
          this.video.removeEventListener('error', onErr);
        };
        if (this.video.readyState >= 2 && this.video.videoWidth > 0) {
          resolve();
          return;
        }
        this.video.addEventListener('loadeddata', onReady);
        this.video.addEventListener('error', onErr);
      });
      await this.video.play();
      this.active = true;
      return {
        width: this.video.videoWidth || 640,
        height: this.video.videoHeight || 480,
      };
    } catch (playErr) {
      this.stop();
      const wrapped = new Error(playErr?.message || 'Camera playback failed');
      wrapped.code = 'CAMERA_UNAVAILABLE';
      throw wrapped;
    }
  }

  stop() {
    this.active = false;
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore track stop error
        }
      }
      this.stream = null;
    }
    if (this.video) {
      try {
        this.video.pause();
      } catch {
        // ignore pause error
      }
      this.video.srcObject = null;
    }
  }
}
