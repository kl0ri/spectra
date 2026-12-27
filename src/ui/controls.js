import { FUTURE_MODULE_SLOTS } from '../modules/future-stubs.js';

/**
 * Main UI controller binding the floating dock, Optics Simulator sheet,
 * Modules sheet, System/HAL diagnostics sheet, touch-drag viewport, and live HUD readouts.
 */
export class ControlsController {
  constructor({ runtime }) {
    this._runtime = runtime;
    this._bus = runtime.bus;
    this._storage = runtime.storage;
    this._activeSheet = null;
    this._toastTimer = null;

    this._cacheElements();
    this._bindDock();
    this._bindVoiceControls();
    this._bindSheets();
    this._bindDisplayControls();
    this._bindSystemControls();
    this._bindViewportDrag();
    this._bindTelemetryListeners();
    this._startClock();

    this._syncAllFromState();
  }

  _cacheElements() {
    this.$ = {
      viewport: document.getElementById('optical-viewport'),
      backdrop: document.getElementById('sheet-backdrop'),
      toast: document.getElementById('spectra-toast'),

      // Voice trigger & typed fallback
      btnVoiceTrigger: document.getElementById('btn-voice-trigger'),
      micBtnWave: document.getElementById('mic-btn-wave'),
      btnTextFallback: document.getElementById('btn-text-fallback'),
      textQueryBar: document.getElementById('text-query-bar'),
      textQueryInput: document.getElementById('text-query-input'),
      btnTextClose: document.getElementById('btn-text-close'),

      // HUD telemetry
      modeBadge: document.getElementById('hud-mode-badge'),
      heading: document.getElementById('hud-heading'),
      clock: document.getElementById('hud-clock'),
      sensorReadout: document.getElementById('hud-sensor-readout'),
      fpsReadout: document.getElementById('hud-fps-readout'),
      specRes: document.getElementById('spec-resolution'),
      specFov: document.getElementById('spec-fov'),
      specPpd: document.getElementById('spec-ppd'),

      // Dock buttons
      btnModeToggle: document.getElementById('btn-mode-toggle'),
      btnModeLabel: document.getElementById('btn-mode-label'),
      btnSensors: document.getElementById('btn-sensors'),
      btnSensorsLabel: document.getElementById('btn-sensors-label'),
      btnDisplaySheet: document.getElementById('btn-display-sheet'),
      btnModulesSheet: document.getElementById('btn-modules-sheet'),
      btnSystemSheet: document.getElementById('btn-system-sheet'),
      btnZen: document.getElementById('btn-zen'),
      btnZenExit: document.getElementById('btn-zen-exit'),

      // Sheets
      sheetDisplay: document.getElementById('sheet-display'),
      sheetModules: document.getElementById('sheet-modules'),
      sheetSystem: document.getElementById('sheet-system'),

      // Display controls
      segFull: document.getElementById('seg-mode-fullscreen'),
      segMono: document.getElementById('seg-mode-monocular'),
      monoControls: document.getElementById('monocular-controls'),
      resPresets: document.getElementById('resolution-presets'),
      posPresets: document.getElementById('placement-presets'),
      sliderArea: document.getElementById('slider-area'),
      outArea: document.getElementById('out-area'),
      sliderFov: document.getElementById('slider-fov'),
      outFov: document.getElementById('out-fov'),
      sliderPosX: document.getElementById('slider-pos-x'),
      outPosX: document.getElementById('out-pos-x'),
      sliderPosY: document.getElementById('slider-pos-y'),
      outPosY: document.getElementById('out-pos-y'),
      sliderBrightness: document.getElementById('slider-brightness'),
      outBrightness: document.getElementById('out-brightness'),
      toggleDrag: document.getElementById('toggle-drag'),
      toggleFrame: document.getElementById('toggle-frame'),
      btnResetOptics: document.getElementById('btn-reset-optics'),

      // Modules sheet
      activeModulesList: document.getElementById('active-modules-list'),
      futureModulesList: document.getElementById('future-modules-list'),

      // System sheet
      halStatusList: document.getElementById('hal-status-list'),
      inputBackendUrl: document.getElementById('input-backend-url'),
      btnTestBackend: document.getElementById('btn-test-backend'),
      backendStatusReadout: document.getElementById('backend-status-readout'),
      toggleSpoken: document.getElementById('toggle-spoken'),
      autominPresets: document.getElementById('automin-presets'),
      segFps30: document.getElementById('seg-fps-30'),
      segFps60: document.getElementById('seg-fps-60'),
      btnRecenterImu: document.getElementById('btn-recenter-imu'),
      btnMicCheck: document.getElementById('btn-mic-check'),
      imuDiagnostics: document.getElementById('imu-diagnostics'),
      btnCameraToggle: document.getElementById('btn-camera-toggle'),
      btnSwitchLens: document.getElementById('btn-switch-lens'),
      btnResetAll: document.getElementById('btn-reset-all'),
    };
  }

  _bindVoiceControls() {
    const voice = this._runtime.hal.voice;

    this.$.btnVoiceTrigger?.addEventListener('click', () => {
      this._closeTextQuery();
      this._closeSheets();
      if (!voice) return;
      if (voice.isListening()) {
        voice.stopListening({ cancel: false, reason: 'manual' });
      } else {
        voice.startListening();
      }
    });

    this.$.btnTextFallback?.addEventListener('click', () => {
      const opening = this.$.textQueryBar.hidden;
      if (opening) {
        this._closeSheets();
        if (voice?.isListening()) voice.stopListening({ cancel: true, reason: 'text-switch' });
        this.$.textQueryBar.hidden = false;
        this.$.btnTextFallback.setAttribute('aria-expanded', 'true');
        this.$.textQueryInput.focus();
      } else {
        this._closeTextQuery();
      }
    });

    this.$.btnTextClose?.addEventListener('click', () => this._closeTextQuery());

    this.$.textQueryBar?.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = this.$.textQueryInput.value.trim();
      if (!q) return;
      this.$.textQueryInput.value = '';
      this._closeTextQuery();
      this._bus.emit('vi:submit-text', { question: q });
    });

    this._bus.on('voice:state', ({ listening }) => {
      if (!this.$.btnVoiceTrigger) return;
      this.$.btnVoiceTrigger.dataset.listening = String(listening);
      this.$.btnVoiceTrigger.setAttribute('aria-pressed', String(listening));
      this.$.btnVoiceTrigger.setAttribute(
        'aria-label',
        listening ? 'Stop listening' : 'Ask SPECTRA with voice'
      );
    });

    this._bus.on('voice:level', ({ level, bars }) => {
      if (!this.$.micBtnWave) return;
      const spans = this.$.micBtnWave.children;
      for (let i = 0; i < spans.length; i++) {
        const v = Array.isArray(bars) && typeof bars[i] === 'number'
          ? Math.max(0.22, Math.min(1, bars[i] * 1.45))
          : Math.max(0.22, Math.min(1, level * (0.65 + (i % 2) * 0.35)));
        spans[i].style.transform = `scaleY(${v.toFixed(2)})`;
      }
    });

    this._bus.on('ui:toast', ({ message }) => {
      if (message) this.toast(message);
    });
  }

  _closeTextQuery() {
    if (!this.$.textQueryBar) return;
    this.$.textQueryBar.hidden = true;
    this.$.btnTextFallback?.setAttribute('aria-expanded', 'false');
    this.$.textQueryInput?.blur();
  }

  _bindDock() {
    this.$.btnModeToggle.addEventListener('click', () => {
      const current = this._storage.getSection('display').mode;
      const next = current === 'fullscreen' ? 'monocular' : 'fullscreen';
      this._updateDisplay({ mode: next });
      this.toast(next === 'monocular' ? 'Monocular Simulator Active' : 'Full-Screen AR Active');
    });

    this.$.btnSensors.addEventListener('click', async () => {
      const sensors = this._runtime.hal.sensors;
      if (sensors.status === 'active') {
        sensors.recenter();
        this.toast('Horizon Zeroed');
        return;
      }
      const ok = await sensors.requestAndStart();
      if (ok) {
        this.toast('Motion Sensors Active');
      } else {
        this.toast(sensors.isSupported() ? 'Sensor Permission Denied' : 'IMU Not Supported Here');
      }
    });

    this.$.btnDisplaySheet.addEventListener('click', () => this._toggleSheet('display'));
    this.$.btnModulesSheet.addEventListener('click', () => {
      this._renderModulesSheet();
      this._toggleSheet('modules');
    });
    this.$.btnSystemSheet.addEventListener('click', () => {
      this._renderHalList();
      this._toggleSheet('system');
    });

    const toggleZen = () => {
      const next = !this._storage.getSection('ui').zenMode;
      this._storage.updateSection('ui', { zenMode: next });
      this._applyZen(next);
      if (next) this._closeSheets();
    };
    this.$.btnZen.addEventListener('click', toggleZen);
    this.$.btnZenExit.addEventListener('click', toggleZen);
  }

  _bindSheets() {
    this.$.backdrop.addEventListener('click', () => this._closeSheets());
    document.querySelectorAll('[data-close-sheet]').forEach((btn) => {
      btn.addEventListener('click', () => this._closeSheets());
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this._activeSheet) this._closeSheets();
    });
  }

  _toggleSheet(name) {
    if (this._activeSheet === name) {
      this._closeSheets();
      return;
    }
    this._closeSheets();
    const map = {
      display: [this.$.sheetDisplay, this.$.btnDisplaySheet],
      modules: [this.$.sheetModules, this.$.btnModulesSheet],
      system: [this.$.sheetSystem, this.$.btnSystemSheet],
    };
    const pair = map[name];
    if (!pair) return;
    this._activeSheet = name;
    this.$.backdrop.hidden = false;
    pair[0].hidden = false;
    pair[1].setAttribute('aria-expanded', 'true');
  }

  _closeSheets() {
    this._activeSheet = null;
    this.$.backdrop.hidden = true;
    [this.$.sheetDisplay, this.$.sheetModules, this.$.sheetSystem].forEach((s) => (s.hidden = true));
    [this.$.btnDisplaySheet, this.$.btnModulesSheet, this.$.btnSystemSheet].forEach((b) =>
      b.setAttribute('aria-expanded', 'false')
    );
  }

  _bindDisplayControls() {
    this.$.segFull.addEventListener('click', () => this._updateDisplay({ mode: 'fullscreen' }));
    this.$.segMono.addEventListener('click', () => this._updateDisplay({ mode: 'monocular' }));

    this.$.resPresets.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-res]');
      if (!btn) return;
      this._updateDisplay({ resolution: btn.dataset.res });
    });

    this.$.posPresets.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pos]');
      if (!btn) return;
      const [x, y] = btn.dataset.pos.split(',').map(Number);
      this._updateDisplay({ offsetXPercent: x, offsetYPercent: y });
    });

    const bindSlider = (el, key, transform = Number) => {
      el.addEventListener('input', () => {
        this._updateDisplay({ [key]: transform(el.value) });
      });
    };

    bindSlider(this.$.sliderArea, 'areaPercent');
    bindSlider(this.$.sliderFov, 'fovDeg');
    bindSlider(this.$.sliderPosX, 'offsetXPercent');
    bindSlider(this.$.sliderPosY, 'offsetYPercent');
    bindSlider(this.$.sliderBrightness, 'brightnessPercent');

    this.$.toggleDrag.addEventListener('change', () => {
      this._updateDisplay({ dragEnabled: this.$.toggleDrag.checked });
      if (this.$.toggleDrag.checked) this.toast('Drag optical frame to move');
    });

    this.$.toggleFrame.addEventListener('change', () => {
      this._updateDisplay({ showFrame: this.$.toggleFrame.checked });
    });

    this.$.btnResetOptics.addEventListener('click', () => {
      const defaults = this._storage.resetSection('display');
      this._runtime.hal.display.applyConfig(defaults);
      this._syncDisplayUI(defaults);
      this.toast('Optics Reset');
    });
  }

  _bindSystemControls() {
    this.$.inputBackendUrl?.addEventListener('change', () => {
      const cleaned = this.$.inputBackendUrl.value.trim().replace(/\/$/, '');
      this._storage.updateSection('visualIntelligence', { backendUrl: cleaned });
      this.toast('Backend URL Saved');
    });

    this.$.btnTestBackend?.addEventListener('click', async () => {
      const cleaned = this.$.inputBackendUrl.value.trim().replace(/\/$/, '');
      this._storage.updateSection('visualIntelligence', { backendUrl: cleaned });
      this.$.backendStatusReadout.textContent = 'Checking backend health…';
      const provider = this._runtime.hal.ai?.getProvider?.('vision');
      const health = await provider?.checkHealth?.();
      if (!health?.reachable) {
        this.$.backendStatusReadout.textContent = `Offline: ${health?.reason || 'Unable to reach /api/health'}`;
        this.toast('Backend Unreachable');
      } else if (!health.configured) {
        this.$.backendStatusReadout.textContent = 'Reachable, but no AI API key is set on the server.';
        this.toast('Server Missing API Key');
      } else {
        this.$.backendStatusReadout.textContent = `Online · ${health.activeProvider?.name || 'Configured'}`;
        this.toast('Visual AI Connected');
      }
      this._renderHalList();
    });

    this.$.toggleSpoken?.addEventListener('change', () => {
      const enabled = this.$.toggleSpoken.checked;
      this._storage.updateSection('visualIntelligence', { spokenResponses: enabled });
      if (!enabled) this._runtime.hal.voice?.stopSpeaking?.();
      this.toast(enabled ? 'Spoken Responses On' : 'Spoken Responses Off');
    });

    this.$.autominPresets?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-sec]');
      if (!btn) return;
      const sec = Number(btn.dataset.sec);
      this._storage.updateSection('visualIntelligence', { autoMinimiseSec: sec });
      this._syncVisualIntelligenceUI();
      this.toast(sec > 0 ? `Auto-Minimise: ${sec}s` : 'Auto-Minimise Off');
    });

    const setFps = async (fps) => {
      this._storage.updateSection('camera', { targetFps: fps });
      this._syncCameraUI();
      await this._runtime.hal.camera.setOptions({ targetFps: fps });
      this.toast(`Camera ${fps} FPS`);
    };

    this.$.segFps30.addEventListener('click', () => setFps(30));
    this.$.segFps60.addEventListener('click', () => setFps(60));

    this.$.btnRecenterImu.addEventListener('click', async () => {
      const sensors = this._runtime.hal.sensors;
      if (sensors.status !== 'active') {
        const ok = await sensors.requestAndStart();
        if (!ok) {
          this.toast('Enable IMU Permissions First');
          return;
        }
      }
      sensors.recenter();
      this.toast('Horizon Calibrated');
    });

    this.$.btnMicCheck.addEventListener('click', async () => {
      const ok = await this._runtime.hal.audio.requestAccess();
      this._renderHalList();
      this.toast(ok ? 'Microphone Ready' : 'Microphone Denied');
    });

    this.$.btnCameraToggle.addEventListener('click', async () => {
      const cam = this._runtime.hal.camera;
      if (cam.status === 'active') {
        cam.stop();
        this.toast('Camera Paused');
      } else {
        await cam.start();
      }
    });

    this.$.btnSwitchLens.addEventListener('click', async () => {
      const camCfg = this._storage.getSection('camera');
      const nextFacing = camCfg.facingMode === 'environment' ? 'user' : 'environment';
      this._storage.updateSection('camera', { facingMode: nextFacing });
      await this._runtime.hal.camera.setOptions({ facingMode: nextFacing });
      this.toast(nextFacing === 'environment' ? 'Rear Camera Active' : 'Front Camera Active');
    });

    this.$.btnResetAll.addEventListener('click', () => {
      const fresh = this._storage.resetAll();
      this._runtime.hal.display.applyConfig(fresh.display);
      for (const mod of this._runtime.modules.listModules()) {
        this._runtime.modules.setEnabled(mod.id, Boolean(fresh.modules[mod.id]));
      }
      this._syncAllFromState();
      this.toast('All Settings Reset');
    });
  }

  _bindViewportDrag() {
    const vp = this.$.viewport;
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let originPctX = 0;
    let originPctY = 0;

    vp.addEventListener('pointerdown', (e) => {
      const cfg = this._storage.getSection('display');
      if (cfg.mode !== 'monocular' || !cfg.dragEnabled) return;
      dragging = true;
      vp.dataset.dragging = 'true';
      vp.setPointerCapture(e.pointerId);
      startX = e.clientX;
      startY = e.clientY;
      originPctX = cfg.offsetXPercent;
      originPctY = cfg.offsetYPercent;
    });

    vp.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dxPct = ((e.clientX - startX) / Math.max(1, window.innerWidth)) * 100;
      const dyPct = ((e.clientY - startY) / Math.max(1, window.innerHeight)) * 100;
      const nextX = Math.round(Math.max(-42, Math.min(42, originPctX + dxPct)));
      const nextY = Math.round(Math.max(-42, Math.min(42, originPctY + dyPct)));
      this._updateDisplay({ offsetXPercent: nextX, offsetYPercent: nextY });
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      vp.dataset.dragging = 'false';
    };

    vp.addEventListener('pointerup', endDrag);
    vp.addEventListener('pointercancel', endDrag);
  }

  _bindTelemetryListeners() {
    this._bus.on('display:updated', ({ config, metrics }) => {
      this._syncDisplayUI(config, metrics);
    });

    this._bus.on('camera:status', (cam) => {
      if (this.$.btnCameraToggle) {
        this.$.btnCameraToggle.textContent = cam.status === 'active' ? 'Pause Camera' : 'Resume Camera';
      }
      if (this.$.fpsReadout) {
        if (cam.status === 'active') {
          const res = cam.width && cam.height ? `${cam.width}×${cam.height}` : 'CAM';
          this.$.fpsReadout.textContent = `${res} · ${cam.fps}FPS`;
        } else {
          this.$.fpsReadout.textContent = `CAM ${cam.status.toUpperCase()}`;
        }
      }
      if (this._activeSheet === 'system') this._renderHalList();
    });

    this._bus.on('sensors:status', (imu) => {
      const live = imu.status === 'active';
      this.$.btnSensors.setAttribute('aria-pressed', String(live));
      this.$.btnSensors.dataset.activeAccent = String(live);
      this.$.btnSensorsLabel.textContent = live ? 'Zero' : 'IMU';
      this.$.sensorReadout.textContent = live ? 'IMU LOCKED' : `IMU ${imu.status.toUpperCase()}`;
      if (!live && this.$.imuDiagnostics) {
        this.$.imuDiagnostics.textContent = `Orientation: ${imu.status}`;
      }
      if (this._activeSheet === 'system') this._renderHalList();
    });

    this._bus.on('sensors:frame', (frame) => {
      if (typeof frame.heading === 'number') {
        const deg = String(Math.round(frame.heading) % 360).padStart(3, '0');
        this.$.heading.textContent = `${deg}°`;
      }
      if (this.$.imuDiagnostics && this._activeSheet === 'system') {
        const h = typeof frame.heading === 'number' ? `${Math.round(frame.heading)}°` : '---';
        this.$.imuDiagnostics.textContent =
          `HDG ${h}  ·  PITCH ${frame.pitch.toFixed(1)}°  ·  ROLL ${frame.roll.toFixed(1)}°`;
      }
    });
  }

  _updateDisplay(patch) {
    const next = this._storage.updateSection('display', patch);
    this._runtime.hal.display.applyConfig(next);
  }

  _syncAllFromState() {
    const state = this._storage.getState();
    this._syncDisplayUI(state.display, this._runtime.hal.display.getMetrics());
    this._syncCameraUI();
    this._syncVisualIntelligenceUI();
    this._applyZen(state.ui.zenMode);
    this._renderModulesSheet();
    this._renderHalList();
  }

  _syncVisualIntelligenceUI() {
    const vi = this._storage.getSection('visualIntelligence');
    if (this.$.inputBackendUrl) {
      this.$.inputBackendUrl.value = vi.backendUrl || '';
    }
    if (this.$.toggleSpoken) {
      this.$.toggleSpoken.checked = Boolean(vi.spokenResponses);
    }
    if (this.$.autominPresets) {
      this.$.autominPresets.querySelectorAll('[data-sec]').forEach((btn) => {
        btn.classList.toggle('is-active', Number(btn.dataset.sec) === Number(vi.autoMinimiseSec));
      });
    }
  }

  _syncDisplayUI(cfg, metrics = null) {
    const isMono = cfg.mode === 'monocular';
    this.$.btnModeToggle.setAttribute('aria-pressed', String(isMono));
    this.$.btnModeLabel.textContent = isMono ? 'Full' : 'Mono';
    this.$.modeBadge.textContent = isMono ? 'MONO SIM' : 'FULL AR';

    this.$.segFull.classList.toggle('is-active', !isMono);
    this.$.segFull.setAttribute('aria-checked', String(!isMono));
    this.$.segMono.classList.toggle('is-active', isMono);
    this.$.segMono.setAttribute('aria-checked', String(isMono));
    this.$.monoControls.classList.toggle('is-disabled', !isMono);

    this.$.resPresets.querySelectorAll('[data-res]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.res === cfg.resolution);
    });

    const posKey = `${cfg.offsetXPercent},${cfg.offsetYPercent}`;
    this.$.posPresets.querySelectorAll('[data-pos]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.pos === posKey);
    });

    this.$.sliderArea.value = String(cfg.areaPercent);
    this.$.outArea.textContent = `${cfg.areaPercent}%`;

    this.$.sliderFov.value = String(cfg.fovDeg);
    this.$.outFov.textContent = `${cfg.fovDeg}°`;

    this.$.sliderPosX.value = String(cfg.offsetXPercent);
    this.$.outPosX.textContent = `${cfg.offsetXPercent > 0 ? '+' : ''}${cfg.offsetXPercent}%`;

    this.$.sliderPosY.value = String(cfg.offsetYPercent);
    this.$.outPosY.textContent = `${cfg.offsetYPercent > 0 ? '+' : ''}${cfg.offsetYPercent}%`;

    this.$.sliderBrightness.value = String(cfg.brightnessPercent);
    this.$.outBrightness.textContent = `${cfg.brightnessPercent}%`;

    this.$.toggleDrag.checked = Boolean(cfg.dragEnabled);
    this.$.toggleFrame.checked = Boolean(cfg.showFrame);

    if (metrics) {
      this.$.specRes.textContent = `${metrics.virtualWidth}×${metrics.virtualHeight}`;
      this.$.specFov.textContent = `${metrics.fovDeg}° FOV`;
      this.$.specPpd.textContent = `${metrics.ppd} PPD`;
    }
  }

  _syncCameraUI() {
    const fps = this._storage.getSection('camera').targetFps;
    this.$.segFps30.classList.toggle('is-active', fps === 30);
    this.$.segFps60.classList.toggle('is-active', fps === 60);
  }

  _applyZen(enabled) {
    document.body.dataset.hudZen = String(Boolean(enabled));
    this.$.btnZen.setAttribute('aria-pressed', String(Boolean(enabled)));
    this.$.btnZenExit.hidden = !enabled;
  }

  _renderModulesSheet() {
    const active = this._runtime.modules.listModules();
    this.$.activeModulesList.innerHTML = '';

    for (const mod of active) {
      const row = document.createElement('div');
      row.className = 'module-item';
      row.innerHTML = `
        <div class="module-item-info">
          <span class="module-item-title">${mod.name}</span>
          <span class="module-item-desc">${mod.description}</span>
          <span class="module-reqs">${mod.requires.join(' · ')}</span>
        </div>
      `;
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.className = 'spectra-switch';
      toggle.checked = mod.enabled;
      toggle.setAttribute('aria-label', `Toggle ${mod.name}`);
      toggle.addEventListener('change', () => {
        this._runtime.modules.setEnabled(mod.id, toggle.checked);
      });
      row.appendChild(toggle);
      this.$.activeModulesList.appendChild(row);
    }

    this.$.futureModulesList.innerHTML = '';
    for (const slot of FUTURE_MODULE_SLOTS) {
      const row = document.createElement('div');
      row.className = 'module-item';
      row.innerHTML = `
        <div class="module-item-info">
          <span class="module-item-title">${slot.name}</span>
          <span class="module-item-desc">${slot.summary}</span>
          <span class="module-reqs">${slot.requires.join(' · ')}</span>
        </div>
        <span class="status-pill">Slot Ready</span>
      `;
      this.$.futureModulesList.appendChild(row);
    }
  }

  _renderHalList() {
    const diag = this._runtime.getDiagnostics();
    const entries = [
      {
        name: 'Camera Interface',
        sub: `${diag.camera.driver} · ${diag.camera.facingMode}`,
        status: diag.camera.status,
      },
      {
        name: 'Display Interface',
        sub: `${diag.display.driver} · ${diag.display.resolution} (${diag.display.ppd} PPD)`,
        status: diag.display.status,
      },
      {
        name: 'Sensor Interface',
        sub: diag.sensors.driver,
        status: diag.sensors.status,
      },
      {
        name: 'Audio Interface',
        sub: diag.audio.driver,
        status: diag.audio.status,
      },
      {
        name: 'AI Provider Bus',
        sub: diag.ai.driver,
        status: diag.ai.status,
      },
    ];

    const toneFor = (st) => {
      if (st === 'active' || st === 'ready') return 'ok';
      if (st === 'starting' || st === 'standby' || st === 'paused' || st === 'idle') return 'warn';
      return 'err';
    };

    this.$.halStatusList.innerHTML = entries
      .map(
        (item) => `
          <div class="hal-item">
            <div class="hal-item-info">
              <span class="hal-item-title">${item.name}</span>
              <span class="hal-item-sub">${item.sub}</span>
            </div>
            <span class="status-pill" data-tone="${toneFor(item.status)}">${item.status}</span>
          </div>
        `
      )
      .join('');
  }

  _startClock() {
    const tick = () => {
      const now = new Date();
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      if (this.$.clock) this.$.clock.textContent = `${hh}:${mm}`;
    };
    tick();
    setInterval(tick, 10000);
  }

  toast(message) {
    if (!this.$.toast) return;
    this.$.toast.textContent = message;
    this.$.toast.hidden = false;
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this.$.toast.hidden = true;
    }, 1800);
  }
}
