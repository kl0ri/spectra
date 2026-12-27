/**
 * Privacy-first Voice Recognition & Optional Speech Synthesis Controller.
 *
 * Privacy contract:
 * - Zero background listening, zero wake-word detection, zero automatic activation.
 * - Microphone and SpeechRecognition activate ONLY when `startListening()` is called
 *   from an explicit user tap.
 * - All audio tracks, AudioContext, and SpeechRecognition instances are immediately
 *   terminated on manual stop, auto-stop on silence, error, or page hide/interruption.
 */

const SILENCE_AUTOSTOP_MS = 1600;
const MAX_LISTEN_MS = 18000;

function isIOSSafari() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export class WebVoiceController {
  constructor({ bus, recognitionCtor = null, mediaDevices = null }) {
    this._bus = bus;
    this._recognitionCtor =
      recognitionCtor ||
      (typeof window !== 'undefined'
        ? window.SpeechRecognition || window.webkitSpeechRecognition || null
        : null);
    this._mediaDevices =
      mediaDevices ||
      (typeof navigator !== 'undefined' ? navigator.mediaDevices || null : null);

    this._listening = false;
    this._recognition = null;
    this._audioStream = null;
    this._audioCtx = null;
    this._analyser = null;
    this._levelRaf = null;
    this._silenceTimer = null;
    this._maxTimer = null;

    this._finalTranscript = '';
    this._interimTranscript = '';
    this._cancelRequested = false;
    this._speechActivityPulse = 0;

    this._onInterrupt = () => {
      if (this._listening) {
        this.stopListening({ cancel: true, reason: 'interrupted' });
      }
      this.stopSpeaking();
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this._onInterrupt();
      });
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this._onInterrupt);
      window.addEventListener('beforeunload', this._onInterrupt);
    }
  }

  isSpeechRecognitionSupported() {
    return typeof this._recognitionCtor === 'function';
  }

  isListening() {
    return this._listening;
  }

  /** Used for diagnostics and automated privacy tests. */
  getActiveAudioTrackCount() {
    if (!this._audioStream) return 0;
    return this._audioStream.getTracks().filter((t) => t.readyState === 'live').length;
  }

  async startListening() {
    if (this._listening) return false;
    if (!this.isSpeechRecognitionSupported()) {
      this._bus.emit('voice:error', {
        code: 'unsupported',
        message: 'Speech recognition is unavailable in this browser. Use typed input instead.',
      });
      return false;
    }

    // Stop any active spoken answer so we never hear our own voice
    this.stopSpeaking();

    this._listening = true;
    this._cancelRequested = false;
    this._finalTranscript = '';
    this._interimTranscript = '';
    this._speechActivityPulse = 0.25;

    this._bus.emit('voice:state', { listening: true });
    this._bus.emit('voice:transcript', { finalText: '', interimText: '', combined: '' });

    // On non-iOS browsers we also sample real mic RMS amplitude strictly during this session.
    // On iOS Safari, webkitSpeechRecognition owns the single hardware audio session, so we
    // avoid competing getUserMedia audio locks while still animating from real speech events.
    if (!isIOSSafari() && this._mediaDevices?.getUserMedia) {
      this._attachLiveMeter().catch(() => {
        // Waveform gracefully uses speech activity levels if meter stream is unavailable
      });
    }

    this._startMeterLoop();
    this._armMaxDurationTimer();

    try {
      const Recognition = this._recognitionCtor;
      const rec = new Recognition();
      this._recognition = rec;

      rec.lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onspeechstart = () => {
        this._speechActivityPulse = 0.72;
        this._clearSilenceTimer();
      };

      rec.onresult = (event) => {
        if (!this._listening) return;
        let finalStr = '';
        let interimStr = '';
        for (let i = 0; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res?.[0]?.transcript || '';
          if (res.isFinal) {
            finalStr += text;
          } else {
            interimStr += text;
          }
        }
        this._finalTranscript = finalStr.trim();
        this._interimTranscript = interimStr.trim();
        this._speechActivityPulse = 0.85;

        const combined = [this._finalTranscript, this._interimTranscript].filter(Boolean).join(' ').trim();
        this._bus.emit('voice:transcript', {
          finalText: this._finalTranscript,
          interimText: this._interimTranscript,
          combined,
        });

        // Reset silence auto-stop timer whenever new words arrive
        if (combined.length > 0) {
          this._armSilenceTimer();
        }
      };

      rec.onspeechend = () => {
        if (this._listening) {
          this._armSilenceTimer(450);
        }
      };

      rec.onerror = (event) => {
        const code = event?.error || 'unknown';
        // 'aborted' happens on deliberate manual cancel; don't show error noise
        if (code === 'aborted' && this._cancelRequested) return;
        const message = this._formatSpeechError(code);
        this._teardownAudioAndTimers();
        this._listening = false;
        this._bus.emit('voice:state', { listening: false });
        if (code === 'no-speech') {
          this._bus.emit('voice:cancelled', { reason: 'no-speech' });
        } else {
          this._bus.emit('voice:error', { code, message });
        }
      };

      rec.onend = () => {
        if (!this._listening) {
          this._teardownAudioAndTimers();
          return;
        }
        this._finishSession();
      };

      rec.start();
      return true;
    } catch (err) {
      this._teardownAudioAndTimers();
      this._listening = false;
      this._bus.emit('voice:state', { listening: false });
      this._bus.emit('voice:error', {
        code: 'start-failed',
        message: err?.message || 'Unable to start microphone listening.',
      });
      return false;
    }
  }

  /**
   * Stops listening immediately and releases every microphone resource.
   * When `cancel` is false (default), submits whatever speech was captured.
   */
  stopListening({ cancel = false, reason = 'manual' } = {}) {
    if (!this._listening) {
      this._teardownAudioAndTimers();
      return;
    }
    this._cancelRequested = Boolean(cancel);

    const rec = this._recognition;
    this._recognition = null;

    if (rec) {
      try {
        if (cancel) {
          rec.abort();
        } else {
          rec.stop();
        }
      } catch {
        // Ignore already-stopped recognition instance
      }
    }

    this._finishSession(reason);
  }

  _finishSession(reason = 'auto') {
    if (!this._listening) return;
    this._listening = false;

    const transcript = [this._finalTranscript, this._interimTranscript].filter(Boolean).join(' ').trim();
    const wasCancelled = this._cancelRequested;

    this._teardownAudioAndTimers();
    this._bus.emit('voice:state', { listening: false });

    if (wasCancelled || !transcript) {
      this._bus.emit('voice:cancelled', { reason: wasCancelled ? reason : 'empty' });
      return;
    }

    this._bus.emit('voice:complete', { transcript, reason });
  }

  async _attachLiveMeter() {
    const stream = await this._mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    // If listening ended while permission prompt resolved, release stream immediately!
    if (!this._listening) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }

    this._audioStream = stream;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 64;
    analyser.smoothingTimeConstant = 0.72;
    source.connect(analyser);

    this._audioCtx = ctx;
    this._analyser = analyser;
  }

  _startMeterLoop() {
    if (typeof requestAnimationFrame !== 'function') return;
    const bins = new Uint8Array(32);

    const tick = () => {
      if (!this._listening) {
        this._levelRaf = null;
        return;
      }

      let level = 0;
      let bars = null;

      if (this._analyser) {
        this._analyser.getByteFrequencyData(bins);
        let sum = 0;
        for (let i = 0; i < 16; i++) sum += bins[i];
        level = Math.min(1, sum / (16 * 155));
        bars = [
          bins[1] / 255,
          bins[3] / 255,
          bins[5] / 255,
          bins[7] / 255,
          bins[9] / 255,
        ];
      } else {
        // Real speech-event driven decay envelope (never fabricated mic capture)
        this._speechActivityPulse = Math.max(0.12, this._speechActivityPulse * 0.93);
        level = this._speechActivityPulse;
      }

      this._bus.emit('voice:level', { level, bars });
      this._levelRaf = requestAnimationFrame(tick);
    };

    this._levelRaf = requestAnimationFrame(tick);
  }

  _teardownAudioAndTimers() {
    this._clearSilenceTimer();
    if (this._maxTimer) {
      clearTimeout(this._maxTimer);
      this._maxTimer = null;
    }
    if (this._levelRaf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._levelRaf);
      this._levelRaf = null;
    }
    if (this._recognition) {
      try {
        this._recognition.onresult = null;
        this._recognition.onend = null;
        this._recognition.onerror = null;
        this._recognition.abort();
      } catch {
        // Ignore teardown errors
      }
      this._recognition = null;
    }
    if (this._audioStream) {
      for (const track of this._audioStream.getTracks()) {
        track.stop();
      }
      this._audioStream = null;
    }
    if (this._audioCtx) {
      try {
        this._audioCtx.close();
      } catch {
        // Ignore
      }
      this._audioCtx = null;
    }
    this._analyser = null;
    this._bus.emit('voice:level', { level: 0, bars: [0, 0, 0, 0, 0] });
  }

  _armSilenceTimer(delay = SILENCE_AUTOSTOP_MS) {
    this._clearSilenceTimer();
    this._silenceTimer = setTimeout(() => {
      if (this._listening) {
        this.stopListening({ cancel: false, reason: 'silence' });
      }
    }, delay);
  }

  _clearSilenceTimer() {
    if (this._silenceTimer) {
      clearTimeout(this._silenceTimer);
      this._silenceTimer = null;
    }
  }

  _armMaxDurationTimer() {
    if (this._maxTimer) clearTimeout(this._maxTimer);
    this._maxTimer = setTimeout(() => {
      if (this._listening) {
        this.stopListening({ cancel: false, reason: 'timeout' });
      }
    }, MAX_LISTEN_MS);
  }

  speak(text) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text) return false;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.03;
      utterance.pitch = 1.0;
      window.speechSynthesis.speak(utterance);
      return true;
    } catch {
      return false;
    }
  }

  stopSpeaking() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }

  _formatSpeechError(code) {
    switch (code) {
      case 'not-allowed':
      case 'service-not-allowed':
        return 'Microphone permission denied. Allow microphone & speech access in Safari settings.';
      case 'audio-capture':
        return 'No microphone detected on this device.';
      case 'network':
        return 'Speech recognition requires a network connection on Safari.';
      default:
        return `Speech recognition stopped (${code}).`;
    }
  }

  destroy() {
    this.stopListening({ cancel: true, reason: 'destroy' });
    this.stopSpeaking();
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this._onInterrupt);
      window.removeEventListener('beforeunload', this._onInterrupt);
    }
  }
}
