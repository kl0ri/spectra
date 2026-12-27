import { EventBus } from './core/event-bus.js';
import { StorageService } from './core/storage.js';
import { SpectraRuntime } from './core/runtime.js';
import { WebCameraDriver } from './hal/web-camera.js';
import { WebDisplayDriver } from './hal/web-display.js';
import { WebSensorDriver } from './hal/web-sensors.js';
import { WebAudioDriver } from './hal/web-audio.js';
import { WebVoiceController } from './hal/web-voice.js';
import { AIRegistry } from './hal/ai-registry.js';
import { RemoteVisualAIProvider } from './hal/remote-ai-provider.js';
import { ModuleManager } from './modules/module-manager.js';
import { OpticalHorizonModule } from './modules/horizon-module.js';
import { OpticalReticleModule } from './modules/reticle-module.js';
import { VisualIntelligenceModule } from './modules/visual-intelligence-module.js';
import { PermissionsController } from './ui/permissions.js';
import { ControlsController } from './ui/controls.js';

async function bootstrap() {
  const bus = new EventBus();
  const storage = new StorageService();
  const initialCamera = storage.getSection('camera');

  const ai = new AIRegistry({ bus });
  const visualAI = new RemoteVisualAIProvider({
    getEndpointUrl: () => storage.getSection('visualIntelligence').backendUrl,
  });
  ai.registerProvider('vision', visualAI);

  // Wire hardware-independent HAL drivers (iPhone Web drivers for v1)
  const hal = {
    camera: new WebCameraDriver({
      videoElement: document.getElementById('camera-feed'),
      bus,
      initialOptions: initialCamera,
    }),
    display: new WebDisplayDriver({
      viewportElement: document.getElementById('optical-viewport'),
      surfaceElement: document.getElementById('hud-surface'),
      bus,
    }),
    sensors: new WebSensorDriver({ bus }),
    audio: new WebAudioDriver({ bus }),
    voice: new WebVoiceController({ bus }),
    ai,
  };

  // Register core optical and visual intelligence modules
  const modules = new ModuleManager({ bus, storage });
  modules.register(new OpticalHorizonModule());
  modules.register(new OpticalReticleModule());
  modules.register(new VisualIntelligenceModule());

  // Assemble runtime and UI controllers
  const runtime = new SpectraRuntime({ bus, storage, hal, modules });
  new PermissionsController({ runtime });
  new ControlsController({ runtime });

  // Expose clean debug / extension handle for future hardware bridge & custom modules
  window.SPECTRA = Object.freeze({
    version: '0.2.0',
    runtime,
    hal,
    modules,
    storage,
    bus,
  });

  await runtime.boot();

  // Register offline-first Service Worker when served over HTTPS or localhost
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('[SPECTRA] Service worker registration skipped:', err.message);
    });
  }
}

bootstrap();
