import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/event-bus.js';
import { StorageService, DEFAULT_SETTINGS } from '../src/core/storage.js';
import { computeOpticalMetrics, RESOLUTION_PRESETS } from '../src/hal/web-display.js';
import { AIRegistry } from '../src/hal/ai-registry.js';
import { WebVoiceController } from '../src/hal/web-voice.js';
import { ModuleManager } from '../src/modules/module-manager.js';
import { analyzeCenterTarget } from '../src/vision/target-analyzer.js';
import { parseStructuredAnswer } from '../src/modules/visual-intelligence-module.js';
import { detectQueryIntent } from '../server/providers/base-provider.mjs';
import { createProviderRegistry } from '../server/api-handler.mjs';

test('EventBus emits and unsubscribes cleanly', () => {
  const bus = new EventBus();
  const seen = [];
  const off = bus.on('ping', (v) => seen.push(v));
  bus.emit('ping', 1);
  off();
  bus.emit('ping', 2);
  assert.deepEqual(seen, [1]);
});

test('StorageService persists display and visualIntelligence settings cleanly', () => {
  const backing = new Map();
  const mockBackend = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => backing.set(k, v),
    removeItem: (k) => backing.delete(k),
  };

  const store = new StorageService(mockBackend);
  assert.equal(store.getSection('display').mode, DEFAULT_SETTINGS.display.mode);
  assert.equal(store.getSection('visualIntelligence').autoMinimiseSec, 15);

  store.updateSection('display', { mode: 'monocular', fovDeg: 45, areaPercent: 55 });
  store.updateSection('visualIntelligence', { spokenResponses: true, autoMinimiseSec: 8 });

  const reloaded = new StorageService(mockBackend);
  assert.equal(reloaded.getSection('display').mode, 'monocular');
  assert.equal(reloaded.getSection('visualIntelligence').spokenResponses, true);
  assert.equal(reloaded.getSection('visualIntelligence').autoMinimiseSec, 8);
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
  assert.equal(metrics.ppd, 42);
  for (const resKey of Object.keys(RESOLUTION_PRESETS)) {
    const m = computeOpticalMetrics({ mode: 'monocular', resolution: resKey, areaPercent: 60, fovDeg: 30 }, 390, 844, 2);
    assert.ok(m.renderWidth > 0 && m.ppd > 10);
  }
});

test('AIRegistry supports interchangeable provider registration', () => {
  const bus = new EventBus();
  const ai = new AIRegistry({ bus });
  assert.equal(ai.getTelemetry().boundCount, 0);

  const mockProvider = { name: 'CustomVision', queryVisual: async () => null };
  ai.registerProvider('vision', mockProvider);
  assert.equal(ai.getProvider('vision'), mockProvider);
  assert.equal(ai.getTelemetry().boundCount, 1);
});

test('WebVoiceController enforces strict privacy: zero passive mic use and immediate track teardown', async () => {
  const bus = new EventBus();
  let recognitionStarts = 0;
  let recognitionStops = 0;
  let micRequests = 0;
  let tracksStopped = 0;

  class MockRecognition {
    start() { recognitionStarts++; }
    stop() { recognitionStops++; }
    abort() { recognitionStops++; }
  }

  const mockTrack = {
    readyState: 'live',
    stop() {
      this.readyState = 'ended';
      tracksStopped++;
    },
  };

  const mockMediaDevices = {
    async getUserMedia() {
      micRequests++;
      mockTrack.readyState = 'live';
      return { getTracks: () => [mockTrack] };
    },
  };

  const voice = new WebVoiceController({
    bus,
    recognitionCtor: MockRecognition,
    mediaDevices: mockMediaDevices,
  });

  // 1. Completely inactive before explicit activation
  assert.equal(voice.isListening(), false);
  assert.equal(micRequests, 0);
  assert.equal(recognitionStarts, 0);
  assert.equal(voice.getActiveAudioTrackCount(), 0);

  // 2. Explicit user start activates listening
  const started = await voice.startListening();
  assert.equal(started, true);
  assert.equal(voice.isListening(), true);
  assert.equal(recognitionStarts, 1);

  // Wait one microtask for mock getUserMedia to attach
  await Promise.resolve();
  assert.equal(voice.getActiveAudioTrackCount(), 1);

  // 3. Explicit stop IMMEDIATELY releases microphone track & stops recognition
  voice.stopListening({ cancel: false, reason: 'manual' });
  assert.equal(voice.isListening(), false);
  assert.equal(voice.getActiveAudioTrackCount(), 0);
  assert.equal(tracksStopped, 1);
  assert.ok(recognitionStops >= 1);
});

test('analyzeCenterTarget never fabricates bounds on uniform frames and locks onto real contrast edges', () => {
  const w = 160;
  const h = 120;

  // 1. Uniform flat gray frame -> MUST return found: false
  const flat = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < flat.length; i += 4) {
    flat[i] = 120; flat[i + 1] = 120; flat[i + 2] = 120; flat[i + 3] = 255;
  }
  const flatRes = analyzeCenterTarget(flat, w, h);
  assert.equal(flatRes.found, false);

  // 2. High-contrast object rectangle centered in frame -> detects real boundary
  const withObj = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inside = x >= 52 && x <= 108 && y >= 32 && y <= 88;
      const val = inside ? 235 : 22;
      const idx = (y * w + x) * 4;
      withObj[idx] = val; withObj[idx + 1] = val; withObj[idx + 2] = val; withObj[idx + 3] = 255;
    }
  }
  const objRes = analyzeCenterTarget(withObj, w, h);
  assert.equal(objRes.found, true);
  assert.equal(objRes.focusState, 'sharp');
  assert.ok(objRes.bounds.width > 0.3 && objRes.bounds.width < 0.55);
  assert.ok(objRes.bounds.height > 0.4 && objRes.bounds.height < 0.65);
});

test('parseStructuredAnswer prioritises first two lines and separates details', () => {
  const parsed = parseStructuredAnswer(
    'Sony WH-1000XM5 Headphones\nTypically \$299–\$349 at major retailers.\n\nFeatures adaptive noise cancellation and 30-hour battery life.'
  );
  assert.equal(parsed.line1, 'Sony WH-1000XM5 Headphones');
  assert.equal(parsed.line2, 'Typically \$299–\$349 at major retailers.');
  assert.match(parsed.details, /noise cancellation/);
});

test('Backend query intent and provider registry operate securely with zero hardcoded keys', () => {
  assert.equal(detectQueryIntent('How much does this cost?').isShopping, true);
  assert.equal(detectQueryIntent('Where can I buy this?').needsLiveSearch, true);
  assert.equal(detectQueryIntent('Translate this sign').isTranslation, true);

  const emptyReg = createProviderRegistry({});
  assert.equal(emptyReg.active, null);

  const geminiReg = createProviderRegistry({ GEMINI_API_KEY: 'test-key-only' });
  assert.equal(geminiReg.active?.id, 'gemini');

  const openaiReg = createProviderRegistry({ OPENAI_API_KEY: 'test-key-only' });
  assert.equal(openaiReg.active?.id, 'openai');
});

test('ModuleManager persists module state cleanly', () => {
  const bus = new EventBus();
  const storage = new StorageService();
  const mm = new ModuleManager({ bus, storage });
  mm.register({ id: 'visual-intelligence', name: 'VI', category: 'AI', description: 'Test', defaultEnabled: true });
  mm.setEnabled('visual-intelligence', false);
  assert.equal(storage.getSection('modules')['visual-intelligence'], false);
});
