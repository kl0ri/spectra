import { DisplayInterface } from './interfaces.js';

export const RESOLUTION_PRESETS = Object.freeze({
  '640x400': { width: 640, height: 400, label: '640×400 Micro-OLED' },
  '640x480': { width: 640, height: 480, label: '640×480 VGA Waveguide' },
  '800x480': { width: 800, height: 480, label: '800×480 Wide Optical' },
  '1280x720': { width: 1280, height: 720, label: '1280×720 720p Combiner' },
  '1920x1080': { width: 1920, height: 1080, label: '1920×1080 Full HD OLED' },
});

/**
 * Pure optical projection solver — testable in Node and used at runtime by WebDisplayDriver.
 */
export function computeOpticalMetrics(config, stageWidth, stageHeight, dpr = 2) {
  const safeW = Math.max(320, stageWidth || 390);
  const safeH = Math.max(320, stageHeight || 844);
  const mode = config.mode === 'monocular' ? 'monocular' : 'fullscreen';
  const preset = RESOLUTION_PRESETS[config.resolution] || RESOLUTION_PRESETS['1280x720'];
  const fovDeg = Math.min(65, Math.max(15, Number(config.fovDeg) || 35));

  if (mode === 'fullscreen') {
    const virtualWidth = Math.round(safeW * dpr);
    const virtualHeight = Math.round(safeH * dpr);
    const screenDiag = Math.hypot(safeW, safeH);
    const fullFov = 62; // Typical iPhone main rear camera effective display FoV
    return {
      mode,
      renderWidth: safeW,
      renderHeight: safeH,
      offsetX: 0,
      offsetY: 0,
      virtualWidth,
      virtualHeight,
      fovDeg: fullFov,
      ppd: Math.round(Math.hypot(virtualWidth, virtualHeight) / fullFov),
      screenPxPerDegree: screenDiag / fullFov,
      hudScale: 1,
    };
  }

  const areaRatio = Math.min(0.95, Math.max(0.28, (Number(config.areaPercent) || 68) / 100));
  const aspect = preset.width / preset.height;
  let renderWidth = safeW * areaRatio;
  let renderHeight = renderWidth / aspect;

  const maxH = safeH * 0.78;
  if (renderHeight > maxH) {
    renderHeight = maxH;
    renderWidth = renderHeight * aspect;
  }

  const maxOffsetX = Math.max(0, (safeW - renderWidth) / 2 - 8);
  const maxOffsetY = Math.max(0, (safeH - renderHeight) / 2 - 16);
  const rawOffsetX = ((Number(config.offsetXPercent) || 0) / 100) * safeW;
  const rawOffsetY = ((Number(config.offsetYPercent) || 0) / 100) * safeH;
  const offsetX = Math.max(-maxOffsetX, Math.min(maxOffsetX, rawOffsetX));
  const offsetY = Math.max(-maxOffsetY, Math.min(maxOffsetY, rawOffsetY));

  const virtualDiag = Math.hypot(preset.width, preset.height);
  const screenDiag = Math.hypot(renderWidth, renderHeight);
  const hudScale = Math.max(0.68, Math.min(1, renderWidth / 340));

  return {
    mode,
    renderWidth: Math.round(renderWidth),
    renderHeight: Math.round(renderHeight),
    offsetX: Math.round(offsetX),
    offsetY: Math.round(offsetY),
    virtualWidth: preset.width,
    virtualHeight: preset.height,
    fovDeg,
    ppd: Math.round(virtualDiag / fovDeg),
    screenPxPerDegree: screenDiag / fovDeg,
    hudScale: Number(hudScale.toFixed(3)),
  };
}

/**
 * Hardware-independent Display Driver simulating Full-Screen AR and Monocular Optical Combiners.
 */
export class WebDisplayDriver extends DisplayInterface {
  constructor({ viewportElement, surfaceElement, bus }) {
    super('web-display', 'Optical Simulator Display');
    this._viewport = viewportElement;
    this._surface = surfaceElement;
    this._bus = bus;
    this._config = null;
    this._metrics = null;

    this._onResize = () => {
      if (this._config) this.applyConfig(this._config);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this._onResize, { passive: true });
      window.addEventListener('orientationchange', this._onResize, { passive: true });
    }
  }

  applyConfig(config) {
    this._config = { ...config };
    const stageW = typeof window !== 'undefined' ? window.innerWidth : 390;
    const stageH = typeof window !== 'undefined' ? window.innerHeight : 844;
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 2, 3) : 2;
    const metrics = computeOpticalMetrics(this._config, stageW, stageH, dpr);
    this._metrics = metrics;

    if (typeof document !== 'undefined') {
      document.body.dataset.displayMode = metrics.mode;
    }

    if (this._viewport) {
      const brightness = Math.min(1, Math.max(0.2, (Number(config.brightnessPercent) || 92) / 100));
      this._viewport.style.setProperty('--hud-brightness', String(brightness));
      this._viewport.style.setProperty('--hud-scale', String(metrics.hudScale));
      this._viewport.dataset.showFrame = String(Boolean(config.showFrame));
      this._viewport.dataset.dragEnabled = String(Boolean(config.dragEnabled) && metrics.mode === 'monocular');

      if (metrics.mode === 'monocular') {
        this._viewport.style.width = `${metrics.renderWidth}px`;
        this._viewport.style.height = `${metrics.renderHeight}px`;
        this._viewport.style.transform = `translate3d(${metrics.offsetX}px, ${metrics.offsetY}px, 0)`;
      } else {
        this._viewport.style.width = '100%';
        this._viewport.style.height = '100%';
        this._viewport.style.transform = 'translate3d(0, 0, 0)';
      }
    }

    this._bus?.emit('display:updated', { config: this._config, metrics });
    return metrics;
  }

  getSurfaceElement() {
    return this._surface;
  }

  getMetrics() {
    return this._metrics;
  }

  getTelemetry() {
    const m = this._metrics;
    return {
      id: this.id,
      driver: this.label,
      status: 'active',
      mode: m?.mode || 'fullscreen',
      resolution: m ? `${m.virtualWidth}×${m.virtualHeight}` : 'auto',
      fovDeg: m?.fovDeg || 35,
      ppd: m?.ppd || 0,
    };
  }

  destroy() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this._onResize);
      window.removeEventListener('orientationchange', this._onResize);
    }
  }
}
