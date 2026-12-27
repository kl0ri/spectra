import { AudioInterface } from './interfaces.js';

/**
 * Hardware-independent microphone driver for future voice command pipelines.
 * Requests audio permission only on explicit user action and releases tracks immediately
 * when idle to preserve battery and avoid the iOS orange mic indicator when unused.
 */
export class WebAudioDriver extends AudioInterface {
  constructor({ bus }) {
    super('web-audio', 'iOS Web Audio / Mic');
    this._bus = bus;
    this._stream = null;
  }

  isSupported() {
    return Boolean(
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function'
    );
  }

  async requestAccess() {
    if (!this.isSupported()) {
      this._setStatus('unsupported');
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      // Release immediately after verifying permission until a Voice module attaches
      for (const track of stream.getTracks()) track.stop();
      this._setStatus('ready');
      return true;
    } catch {
      this._setStatus('denied');
      return false;
    }
  }

  stop() {
    if (this._stream) {
      for (const track of this._stream.getTracks()) track.stop();
      this._stream = null;
    }
  }

  getTelemetry() {
    return {
      id: this.id,
      driver: this.label,
      status: this.status,
      supported: this.isSupported(),
    };
  }

  _setStatus(status) {
    this.status = status;
    this._bus?.emit('audio:status', this.getTelemetry());
  }
}
