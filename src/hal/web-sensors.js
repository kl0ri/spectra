import { SensorInterface } from './interfaces.js';

function normalizeAngle(deg) {
  let a = deg % 360;
  if (a < 0) a += 360;
  return a;
}

function shortestDelta(from, to) {
  let diff = ((to - from + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return diff;
}

/**
 * iPhone Safari & Web DeviceOrientation / DeviceMotion IMU Driver.
 *
 * Uses explicit iOS 13+ permission requests, lightweight low-pass filtering,
 * and rAF-throttled dispatch so HUD updates remain 60fps with minimal CPU & battery impact.
 */
export class WebSensorDriver extends SensorInterface {
  constructor({ bus }) {
    super('web-sensors', 'iOS CoreMotion / Web IMU');
    this._bus = bus;
    this._active = false;
    this._rafId = null;
    this._dirty = false;

    this._raw = {
      heading: null,
      pitch: 0,
      roll: 0,
      accel: null,
      rotRate: null,
      timestamp: 0,
    };

    this._smoothed = {
      heading: null,
      pitch: 0,
      roll: 0,
    };

    this._zeroOffset = {
      pitch: 0,
      roll: 0,
    };

    this._onOrientation = this._handleOrientation.bind(this);
    this._onMotion = this._handleMotion.bind(this);
    this._flushLoop = this._flush.bind(this);
  }

  isSupported() {
    return typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;
  }

  requiresUserGesture() {
    return (
      typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function'
    );
  }

  async requestAndStart() {
    if (!this.isSupported()) {
      this._setStatus('unsupported');
      return false;
    }

    try {
      if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        const res = await DeviceOrientationEvent.requestPermission();
        if (res !== 'granted') {
          this._setStatus('denied');
          return false;
        }
      }
      if (
        typeof DeviceMotionEvent !== 'undefined' &&
        typeof DeviceMotionEvent.requestPermission === 'function'
      ) {
        try {
          await DeviceMotionEvent.requestPermission();
        } catch {
          // Orientation alone is still sufficient for horizon & compass
        }
      }
    } catch {
      this._setStatus('denied');
      return false;
    }

    this.startListening();
    return true;
  }

  startListening() {
    if (this._active || !this.isSupported()) return;
    this._active = true;
    window.addEventListener('deviceorientation', this._onOrientation, { passive: true });
    if ('DeviceMotionEvent' in window) {
      window.addEventListener('devicemotion', this._onMotion, { passive: true });
    }
    this._setStatus('active');
  }

  stop() {
    if (!this._active) return;
    this._active = false;
    window.removeEventListener('deviceorientation', this._onOrientation);
    window.removeEventListener('devicemotion', this._onMotion);
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this._setStatus('idle');
  }

  recenter() {
    this._zeroOffset.pitch = this._raw.pitch;
    this._zeroOffset.roll = this._raw.roll;
    this._dirty = true;
    this._scheduleFlush();
  }

  getLatestFrame() {
    return {
      heading: this._smoothed.heading,
      pitch: this._smoothed.pitch - this._zeroOffset.pitch,
      roll: this._smoothed.roll - this._zeroOffset.roll,
      accel: this._raw.accel,
      rotRate: this._raw.rotRate,
      timestamp: this._raw.timestamp,
      status: this.status,
    };
  }

  getTelemetry() {
    return {
      id: this.id,
      driver: this.label,
      status: this.status,
      supported: this.isSupported(),
      hasCompass: this._smoothed.heading !== null,
    };
  }

  _handleOrientation(e) {
    // iPhone Safari exposes true magnetic heading via webkitCompassHeading
    let heading = null;
    if (typeof e.webkitCompassHeading === 'number' && !Number.isNaN(e.webkitCompassHeading)) {
      heading = normalizeAngle(e.webkitCompassHeading);
    } else if (typeof e.alpha === 'number' && !Number.isNaN(e.alpha)) {
      heading = normalizeAngle(360 - e.alpha);
    }

    // When holding an iPhone upright like AR glasses, beta ≈ 90° is level horizon.
    const screenAngle = (window.screen?.orientation?.angle ?? window.orientation ?? 0);
    let pitch = 0;
    let roll = 0;

    if (typeof e.beta === 'number' && typeof e.gamma === 'number') {
      if (screenAngle === 90) {
        pitch = -e.gamma - 90;
        roll = e.beta;
      } else if (screenAngle === -90 || screenAngle === 270) {
        pitch = e.gamma - 90;
        roll = -e.beta;
      } else {
        pitch = e.beta - 90;
        roll = e.gamma;
      }
    }

    this._raw.heading = heading;
    this._raw.pitch = Math.max(-85, Math.min(85, pitch));
    this._raw.roll = Math.max(-65, Math.min(65, roll));
    this._raw.timestamp = Date.now();
    this._dirty = true;
    this._scheduleFlush();
  }

  _handleMotion(e) {
    if (e.accelerationIncludingGravity) {
      this._raw.accel = {
        x: Number((e.accelerationIncludingGravity.x || 0).toFixed(2)),
        y: Number((e.accelerationIncludingGravity.y || 0).toFixed(2)),
        z: Number((e.accelerationIncludingGravity.z || 0).toFixed(2)),
      };
    }
    if (e.rotationRate) {
      this._raw.rotRate = {
        alpha: Number((e.rotationRate.alpha || 0).toFixed(1)),
        beta: Number((e.rotationRate.beta || 0).toFixed(1)),
        gamma: Number((e.rotationRate.gamma || 0).toFixed(1)),
      };
    }
  }

  _scheduleFlush() {
    if (this._rafId !== null) return;
    this._rafId = requestAnimationFrame(this._flushLoop);
  }

  _flush() {
    this._rafId = null;
    if (!this._dirty || !this._active) return;
    this._dirty = false;

    const alpha = 0.22; // Smooth low-pass damping for optical stability
    if (this._raw.heading !== null) {
      if (this._smoothed.heading === null) {
        this._smoothed.heading = this._raw.heading;
      } else {
        this._smoothed.heading = normalizeAngle(
          this._smoothed.heading + shortestDelta(this._smoothed.heading, this._raw.heading) * alpha
        );
      }
    }
    this._smoothed.pitch += (this._raw.pitch - this._smoothed.pitch) * alpha;
    this._smoothed.roll += (this._raw.roll - this._smoothed.roll) * alpha;

    this._bus?.emit('sensors:frame', this.getLatestFrame());
  }

  _setStatus(status) {
    this.status = status;
    this._bus?.emit('sensors:status', this.getTelemetry());
  }
}
