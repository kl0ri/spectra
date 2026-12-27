/**
 * Camera fallback & permission prompt controller.
 * Keeps the camera layer graceful on desktop browsers, denied permissions, or paused states.
 */
export class PermissionsController {
  constructor({ runtime }) {
    this._runtime = runtime;
    this._fallback = document.getElementById('camera-fallback');
    this._title = document.getElementById('camera-fallback-title');
    this._detail = document.getElementById('camera-fallback-detail');
    this._btn = document.getElementById('btn-enable-camera');
    this._dot = document.getElementById('hud-camera-dot');

    this._btn?.addEventListener('click', () => {
      this._runtime.hal.camera.start();
    });

    this._runtime.bus.on('camera:status', (telemetry) => this._render(telemetry));
  }

  _render(telemetry) {
    if (this._dot) {
      this._dot.dataset.state = telemetry.status;
    }

    if (!this._fallback) return;

    if (telemetry.status === 'active') {
      this._fallback.hidden = true;
      return;
    }

    this._fallback.hidden = false;

    if (telemetry.status === 'starting') {
      this._title.textContent = 'INITIALISING OPTICS';
      this._detail.textContent = 'Requesting rear camera passthrough…';
      this._btn.hidden = true;
    } else if (telemetry.status === 'paused') {
      this._title.textContent = 'OPTICAL FEED PAUSED';
      this._detail.textContent = 'Camera stream paused to conserve battery.';
      this._btn.textContent = 'Resume Camera';
      this._btn.hidden = false;
    } else if (telemetry.status === 'error') {
      this._title.textContent = 'CAMERA UNAVAILABLE';
      this._detail.textContent = telemetry.error || 'Enable HTTPS and camera access in Safari.';
      this._btn.textContent = 'Retry Rear Camera';
      this._btn.hidden = false;
    } else {
      this._title.textContent = 'OPTICAL FEED STANDBY';
      this._detail.textContent = 'Enable rear camera to begin live AR passthrough.';
      this._btn.textContent = 'Activate Rear Camera';
      this._btn.hidden = false;
    }
  }
}
