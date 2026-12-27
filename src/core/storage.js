/**
 * Persistent local storage for SPECTRA settings and module preferences.
 * Falls back to in-memory storage if localStorage is unavailable.
 */

const STORAGE_KEY = 'spectra.os.settings.v1';

export const DEFAULT_SETTINGS = Object.freeze({
  version: 1,
  display: {
    mode: 'fullscreen', // 'fullscreen' | 'monocular'
    resolution: '1280x720',
    areaPercent: 68,
    fovDeg: 35,
    offsetXPercent: 0,
    offsetYPercent: 0,
    brightnessPercent: 92,
    showFrame: true,
    dragEnabled: false,
  },
  camera: {
    facingMode: 'environment', // 'environment' | 'user'
    targetFps: 30, // 30 (Eco) | 60 (Fluid)
  },
  modules: {
    'optical-horizon': true,
    'optical-reticle': true,
    'visual-intelligence': true,
  },
  visualIntelligence: {
    backendUrl: '',
    spokenResponses: false,
    autoMinimiseSec: 15,
  },
  ui: {
    zenMode: false,
  },
});

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function deepMerge(base, override) {
  if (!override || typeof override !== 'object') return clone(base);
  const result = clone(base);
  for (const key of Object.keys(result)) {
    if (Object.prototype.hasOwnProperty.call(override, key)) {
      const baseVal = result[key];
      const nextVal = override[key];
      if (
        baseVal &&
        typeof baseVal === 'object' &&
        !Array.isArray(baseVal) &&
        nextVal &&
        typeof nextVal === 'object' &&
        !Array.isArray(nextVal)
      ) {
        result[key] = deepMerge(baseVal, nextVal);
      } else if (nextVal !== undefined) {
        result[key] = nextVal;
      }
    }
  }
  return result;
}

export class StorageService {
  constructor(backend = null) {
    this._backend = backend || this._resolveBackend();
    this._state = this._load();
    this._listeners = new Set();
  }

  _resolveBackend() {
    try {
      if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
        const probe = '__spectra_probe__';
        globalThis.localStorage.setItem(probe, '1');
        globalThis.localStorage.removeItem(probe);
        return globalThis.localStorage;
      }
    } catch {
      // Fall back to ephemeral memory storage
    }
    const mem = new Map();
    return {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k),
    };
  }

  _load() {
    try {
      const raw = this._backend.getItem(STORAGE_KEY);
      if (!raw) return clone(DEFAULT_SETTINGS);
      const parsed = JSON.parse(raw);
      return deepMerge(DEFAULT_SETTINGS, parsed);
    } catch {
      return clone(DEFAULT_SETTINGS);
    }
  }

  _persist() {
    try {
      this._backend.setItem(STORAGE_KEY, JSON.stringify(this._state));
    } catch (err) {
      console.warn('[SPECTRA Storage] Failed to persist settings:', err);
    }
  }

  getState() {
    return clone(this._state);
  }

  getSection(section) {
    return clone(this._state[section]);
  }

  updateSection(section, patch) {
    if (!this._state[section] || typeof this._state[section] !== 'object') {
      throw new Error(`Unknown settings section: ${section}`);
    }
    this._state[section] = { ...this._state[section], ...patch };
    this._persist();
    const snapshot = this.getState();
    for (const listener of this._listeners) {
      listener(snapshot, section);
    }
    return this.getSection(section);
  }

  resetSection(section) {
    if (!DEFAULT_SETTINGS[section]) return;
    this._state[section] = clone(DEFAULT_SETTINGS[section]);
    this._persist();
    const snapshot = this.getState();
    for (const listener of this._listeners) {
      listener(snapshot, section);
    }
    return this.getSection(section);
  }

  resetAll() {
    this._state = clone(DEFAULT_SETTINGS);
    this._persist();
    const snapshot = this.getState();
    for (const listener of this._listeners) {
      listener(snapshot, '*');
    }
    return snapshot;
  }

  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }
}
