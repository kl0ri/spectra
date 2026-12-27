import { CameraInterface } from './interfaces.js';

/**
 * iPhone Safari / WebRTC MediaDevices camera driver.
 * Defaults to rear camera ('environment') at 30fps for low heat and battery draw.
 */
export class WebCameraDriver extends CameraInterface {
  constructor({ videoElement, bus, initialOptions = {} }) {
    super('web-camera', 'iOS WebRTC Camera');
    this._video = videoElement;
    this._bus = bus;
    this._stream = null;
    this._options = {
      facingMode: initialOptions.facingMode || 'environment',
      targetFps: initialOptions.targetFps || 30,
    };
    this._lastError = null;
    this._activeSettings = null;
  }

  isSupported() {
    return Boolean(
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function'
    );
  }

  async start() {
    if (!this.isSupported()) {
      this._setStatus('error', 'Camera API requires HTTPS on mobile Safari.');
      return false;
    }

    this.stop();
    this._setStatus('starting');

    const constraints = {
      audio: false,
      video: {
        facingMode: { ideal: this._options.facingMode },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: this._options.targetFps, max: this._options.targetFps },
      },
    };

    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      this._stream = stream;
      const track = stream.getVideoTracks()[0];
      this._activeSettings = track && typeof track.getSettings === 'function'
        ? track.getSettings()
        : null;

      if (this._video) {
        this._video.srcObject = stream;
        this._video.muted = true;
        this._video.playsInline = true;
        await this._video.play();
      }

      this._lastError = null;
      this._setStatus('active');
      return true;
    } catch (err) {
      const message = this._formatError(err);
      this._setStatus('error', message);
      return false;
    }
  }

  stop() {
    if (this._stream) {
      for (const track of this._stream.getTracks()) {
        track.stop();
      }
      this._stream = null;
    }
    if (this._video) {
      this._video.srcObject = null;
    }
    this._activeSettings = null;
    if (this.status === 'active' || this.status === 'starting') {
      this._setStatus('paused');
    }
  }

  async setOptions(patch) {
    this._options = { ...this._options, ...patch };
    if (this.status === 'active') {
      return this.start();
    }
    return true;
  }

  /**
   * Synchronous frame capture hook for future AI Vision modules.
   * Returns an HTMLCanvasElement snapshot of the live camera feed, or null if inactive.
   */
  captureFrame(maxWidth = 640) {
    if (this.status !== 'active' || !this._video || !this._video.videoWidth) {
      return null;
    }
    const scale = Math.min(1, maxWidth / this._video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(this._video.videoWidth * scale);
    canvas.height = Math.round(this._video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(this._video, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  getTelemetry() {
    const width = this._activeSettings?.width || this._video?.videoWidth || 0;
    const height = this._activeSettings?.height || this._video?.videoHeight || 0;
    const fps = this._activeSettings?.frameRate
      ? Math.round(this._activeSettings.frameRate)
      : this._options.targetFps;

    return {
      id: this.id,
      driver: this.label,
      status: this.status,
      facingMode: this._options.facingMode,
      width,
      height,
      fps,
      error: this._lastError,
    };
  }

  _setStatus(status, error = null) {
    this.status = status;
    this._lastError = error;
    this._bus?.emit('camera:status', this.getTelemetry());
  }

  _formatError(err) {
    if (!err) return 'Unable to access camera.';
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      return 'Camera permission denied. Allow camera access in Safari settings.';
    }
    if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      return 'No camera detected on this device.';
    }
    if (err.name === 'NotReadableError') {
      return 'Camera is currently in use by another app.';
    }
    return err.message || 'Camera initialization failed.';
  }
}
