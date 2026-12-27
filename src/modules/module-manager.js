/**
 * SPECTRA Modular OS Manager.
 *
 * Modules declare metadata, required HAL capabilities, and mount/unmount lifecycles.
 * All modules render into the hardware-independent DisplayInterface surface, so they
 * work identically in Full-Screen AR, Monocular Simulator, or future AR glasses hardware.
 */
export class ModuleManager {
  constructor({ bus, storage }) {
    this._bus = bus;
    this._storage = storage;
    /** @type {Map<string, object>} */
    this._registry = new Map();
    /** @type {Map<string, HTMLElement>} */
    this._containers = new Map();
    this._layerEl = null;
    this._runtime = null;
    this._unsubs = [];
  }

  register(moduleInstance) {
    if (!moduleInstance?.id) {
      throw new Error('Module must define a unique string id.');
    }
    this._registry.set(moduleInstance.id, moduleInstance);
  }

  init(surfaceElement, runtime) {
    this._layerEl = surfaceElement?.querySelector('#module-layer') || surfaceElement;
    this._runtime = runtime;

    const modulePrefs = this._storage.getSection('modules');
    for (const [id, mod] of this._registry.entries()) {
      const shouldEnable =
        typeof modulePrefs[id] === 'boolean' ? modulePrefs[id] : Boolean(mod.defaultEnabled);
      if (shouldEnable) {
        this._mountModule(mod);
      }
    }

    this._unsubs.push(
      this._bus.on('sensors:frame', (frame) => {
        for (const id of this._containers.keys()) {
          this._registry.get(id)?.onSensorFrame?.(frame);
        }
      }),
      this._bus.on('display:updated', (payload) => {
        for (const id of this._containers.keys()) {
          this._registry.get(id)?.onDisplayChange?.(payload.metrics, payload.config);
        }
      })
    );
  }

  isEnabled(id) {
    return this._containers.has(id);
  }

  setEnabled(id, enabled) {
    const mod = this._registry.get(id);
    if (!mod) return false;

    if (enabled && !this._containers.has(id)) {
      this._mountModule(mod);
    } else if (!enabled && this._containers.has(id)) {
      this._unmountModule(mod);
    }

    this._storage.updateSection('modules', { [id]: Boolean(enabled) });
    this._bus.emit('modules:changed', this.listModules());
    return true;
  }

  listModules() {
    return Array.from(this._registry.values()).map((mod) => ({
      id: mod.id,
      name: mod.name,
      category: mod.category,
      description: mod.description,
      requires: mod.requires || [],
      enabled: this._containers.has(mod.id),
    }));
  }

  _mountModule(mod) {
    if (!this._layerEl) return;
    const container = document.createElement('div');
    container.className = `spectra-module spectra-module--${mod.id}`;
    container.dataset.moduleId = mod.id;
    this._layerEl.appendChild(container);
    this._containers.set(mod.id, container);

    mod.mount?.(container, this._runtime);

    const metrics = this._runtime?.hal?.display?.getMetrics?.();
    if (metrics) mod.onDisplayChange?.(metrics);
    const frame = this._runtime?.hal?.sensors?.getLatestFrame?.();
    if (frame) mod.onSensorFrame?.(frame);
  }

  _unmountModule(mod) {
    const container = this._containers.get(mod.id);
    if (!container) return;
    try {
      mod.unmount?.();
    } finally {
      container.remove();
      this._containers.delete(mod.id);
    }
  }

  destroy() {
    for (const unsub of this._unsubs) unsub();
    this._unsubs = [];
    for (const mod of this._registry.values()) {
      this._unmountModule(mod);
    }
  }
}
