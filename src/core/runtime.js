/**
 * SpectraRuntime — central coordinator binding HAL drivers, persistent storage,
 * module manager, and battery-aware lifecycle suspension on iPhone Safari.
 */
export class SpectraRuntime {
  constructor({ bus, storage, hal, modules }) {
    this.bus = bus;
    this.storage = storage;
    this.hal = hal; // { camera, display, sensors, audio, ai }
    this.modules = modules;

    this._wasCameraActiveBeforeHide = false;
    this._wasSensorsActiveBeforeHide = false;
    this._clockTimer = null;

    this._onVisibilityChange = this._handleVisibilityChange.bind(this);
  }

  async boot() {
    const state = this.storage.getState();

    // 1. Apply persisted display projection configuration immediately
    this.hal.display.applyConfig(state.display);

    // 2. Mount enabled optical modules into the hardware-independent display surface
    this.modules.init(this.hal.display.getSurfaceElement(), this);

    // 3. Attach battery-saving page visibility handler
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }

    // 4. Auto-start sensors only if device does not require explicit iOS tap permission
    if (this.hal.sensors.isSupported() && !this.hal.sensors.requiresUserGesture()) {
      this.hal.sensors.startListening();
    }

    // 5. Attempt live rear camera startup immediately
    await this.hal.camera.start();

    this.bus.emit('runtime:ready', this.getDiagnostics());
  }

  _handleVisibilityChange() {
    if (document.hidden) {
      // Conserve iPhone battery and release hardware sensors when backgrounded
      this._wasCameraActiveBeforeHide = this.hal.camera.status === 'active';
      this._wasSensorsActiveBeforeHide = this.hal.sensors.status === 'active';
      if (this._wasCameraActiveBeforeHide) this.hal.camera.stop();
      if (this._wasSensorsActiveBeforeHide) this.hal.sensors.stop();
      this.hal.voice?.stopListening?.({ cancel: true, reason: 'backgrounded' });
      this.hal.voice?.stopSpeaking?.();
      this.bus.emit('runtime:suspended');
    } else {
      if (this._wasCameraActiveBeforeHide) this.hal.camera.start();
      if (this._wasSensorsActiveBeforeHide) this.hal.sensors.startListening();
      this.bus.emit('runtime:resumed');
    }
  }

  getDiagnostics() {
    return {
      camera: this.hal.camera.getTelemetry(),
      display: this.hal.display.getTelemetry(),
      sensors: this.hal.sensors.getTelemetry(),
      audio: this.hal.audio.getTelemetry(),
      ai: this.hal.ai.getTelemetry(),
    };
  }

  destroy() {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
    this.hal.voice?.destroy?.();
    this.hal.camera.stop();
    this.hal.sensors.stop();
    this.hal.audio.stop();
    this.hal.display.destroy?.();
  }
}
