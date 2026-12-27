/**
 * Hardware Abstraction Layer (HAL) Interfaces for SPECTRA OS.
 *
 * All UI and AR modules depend strictly on these hardware-independent contracts.
 * Today they are backed by iPhone Safari Web APIs; later they can be swapped for
 * physical AR glasses drivers (micro-OLED display link, onboard IMU, companion BLE/USB,
 * or edge NPU / cloud AI providers) with zero changes to upper layers.
 */

export class CameraInterface {
  constructor(id, label) {
    this.id = id;
    this.label = label;
    this.status = 'idle'; // 'idle' | 'starting' | 'active' | 'paused' | 'error'
  }
  async start() { throw new Error('CameraInterface.start() not implemented'); }
  stop() { throw new Error('CameraInterface.stop() not implemented'); }
  async setOptions(_opts) { throw new Error('CameraInterface.setOptions() not implemented'); }
  /** Captures a raw video frame (ImageBitmap / Canvas) for future AI vision pipelines. */
  captureFrame() { return null; }
  getTelemetry() { return { status: this.status, driver: this.label }; }
}

export class DisplayInterface {
  constructor(id, label) {
    this.id = id;
    this.label = label;
  }
  applyConfig(_config) { throw new Error('DisplayInterface.applyConfig() not implemented'); }
  getSurfaceElement() { throw new Error('DisplayInterface.getSurfaceElement() not implemented'); }
  getMetrics() { throw new Error('DisplayInterface.getMetrics() not implemented'); }
}

export class SensorInterface {
  constructor(id, label) {
    this.id = id;
    this.label = label;
    this.status = 'idle'; // 'idle' | 'active' | 'denied' | 'unsupported'
  }
  isSupported() { return false; }
  async requestAndStart() { throw new Error('SensorInterface.requestAndStart() not implemented'); }
  stop() { throw new Error('SensorInterface.stop() not implemented'); }
  recenter() {}
  getLatestFrame() { return null; }
  getTelemetry() { return { status: this.status, driver: this.label }; }
}

export class AudioInterface {
  constructor(id, label) {
    this.id = id;
    this.label = label;
    this.status = 'idle'; // 'idle' | 'ready' | 'denied' | 'unsupported'
  }
  isSupported() { return false; }
  async requestAccess() { throw new Error('AudioInterface.requestAccess() not implemented'); }
  stop() {}
  getTelemetry() { return { status: this.status, driver: this.label }; }
}

export class AIInterface {
  constructor(id, label) {
    this.id = id;
    this.label = label;
  }
  registerProvider(_capability, _provider) {
    throw new Error('AIInterface.registerProvider() not implemented');
  }
  getProvider(_capability) { return null; }
  listCapabilities() { return []; }
}
