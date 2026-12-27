import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/event-bus.js';
import { StorageService, DEFAULT_SETTINGS } from '../src/core/storage.js';
import { computeOpticalMetrics, RESOLUTION_PRESETS } from '../src/hal/web-display.js';
import { AIRegistry } from '../src/hal/ai-registry.js';
import { ModuleManager } from '../src/modules/module-manager.js';

test('EventBus emits and unsubscribes cleanly', () => {
  const bus = new EventBus();
  const seen = [];
  const off = bus.on('ping', (v) => seen.push(v));
  bus.emit('ping', 1);
  off();
  bus.emit('ping', 2);
  assert.deepEqual(seen, [1]);
});

test('StorageService persists updates and restores defaults cleanly', () => {
  const backing = new Map();
  const mockBackend = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => backing.set(k, v),
    removeItem: (k) => backing.delete(k),
  };

  const store = new StorageService(mockBackend);
  assert.equal(store.getSection('display').mode, DEFAULT_SETTINGS.display.mode);

  store.updateSection('display', { mode: 'monocular', fovDeg: 45, areaPercent: 55 });

  // Re-instantiate against same backing store to verify persistence
  const reloaded = new StorageService(mockBackend);
  const display = reloaded.getSection('display');
  assert.equal(display.mode, 'monocular');
  assert.equal(display.fovDeg, 45);
  assert.equal(display.areaPercent, 55);

  reloaded.resetSection('display');
  assert.equal(reloaded.getSection('display').mode, 'fullscreen');
});

test('computeOpticalMetrics calculates accurate monocular aspect ratio, clamping, and PPD', () => {
  const metrics = computeOpticalMetrics(
    {
      mode: 'monocular',
      resolution: '1280x720',
      areaPercent: 70,
      fovDeg: 35,
      offsetXPercent: 20,
      offsetYPercent: -15,
    },
    390,
    844,
    3
  );

  assert.equal(metrics.mode, 'monocular');
  assert.equal(metrics.virtualWidth, 1280);
  assert.equal(metrics.virtualHeight, 720);
  assert.equal(metrics.renderWidth, Math.round(390 * 0.7));
  assert.equal(metrics.renderHeight, Math.round((390 * 0.7) / (1280 / 720)));
  // Diagonal of 1280x720 is ~1468.6px; / 35 deg ≈ 42 PPD
  assert.equal(metrics.ppd, 42);
  assert.ok(metrics.screenPxPerDegree > 0);

  // Fullscreen mode uses full stage
  const full = computeOpticalMetrics({ mode: 'fullscreen' }, 390, 844, 3);
  assert.equal(full.renderWidth, 390);
  assert.equal(full.renderHeight, 844);
  assert.equal(full.offsetX, 0);
  assert.equal(full.offsetY, 0);
});

test('All declared resolution presets produce valid metrics', () => {
  for (const resKey of Object.keys(RESOLUTION_PRESETS)) {
    const m = computeOpticalMetrics(
      { mode: 'monocular', resolution: resKey, areaPercent: 60, fovDeg: 30 },
      390,
      844,
      2
    );
    assert.ok(m.renderWidth > 0 && m.renderHeight > 0);
    assert.ok(m.ppd > 10);
  }
});

test('AIRegistry ships with zero fake providers and supports runtime registration', () => {
  const bus = new EventBus();
  const ai = new AIRegistry({ bus });

  assert.equal(ai.getTelemetry().boundCount, 0);
  assert.equal(ai.getProvider('vision'), null);
  assert.ok(ai.listCapabilities().every((c) => c.connected === false));

  const mockProvider = { name: 'LocalVisionTest', analyze: async () => null };
  ai.registerProvider('vision', mockProvider);
  assert.equal(ai.getProvider('vision'), mockProvider);
  assert.equal(ai.getTelemetry().boundCount, 1);
});

test('ModuleManager persists enable/disable state cleanly', () => {
  const bus = new EventBus();
  const storage = new StorageService();
  const mm = new ModuleManager({ bus, storage });
  let mounted = 0;

  mm.register({
    id: 'optical-reticle',
    name: 'Test Reticle',
    category: 'Optics',
    description: 'Test',
    defaultEnabled: true,
    mount: () => { mounted += 1; },
    unmount: () => { mounted -= 1; },
  });

  // Initialize without DOM (unit check on registry/storage behavior)
  assert.equal(mm.listModules().length, 1);
  mm.setEnabled('optical-reticle', false);
  assert.equal(storage.getSection('modules')['optical-reticle'], false);
  assert.equal(mounted, 0);
});
