/**
 * Optical Reticle & Angular FoV Reference Module.
 *
 * Displays a whisper-clean center aperture dot and calibrated 10° angular brackets
 * whose pixel width scales in real time with the simulated Field of View.
 */
export class OpticalReticleModule {
  constructor() {
    this.id = 'optical-reticle';
    this.name = 'Precision Optical Reticle';
    this.category = 'Optics';
    this.description = 'Center focal point with 10° FoV-calibrated angular reference brackets.';
    this.requires = ['DisplayInterface'];
    this.defaultEnabled = true;

    this._el = null;
    this._ring = null;
    this._fovTag = null;
  }

  mount(container) {
    this._el = container;
    container.innerHTML = `
      <div class="reticle-frame" data-role="reticle-frame" aria-hidden="true">
        <span class="reticle-bracket reticle-bracket--l"></span>
        <span class="reticle-dot"></span>
        <span class="reticle-bracket reticle-bracket--r"></span>
        <span class="reticle-span-label" data-role="fov-span">10°</span>
      </div>
    `;
    this._ring = container.querySelector('[data-role="reticle-frame"]');
    this._fovTag = container.querySelector('[data-role="fov-span"]');
  }

  onDisplayChange(metrics) {
    if (!metrics || !this._ring) return;
    // Scale 10° optical span dynamically based on active DisplayInterface FoV
    const spanPx = Math.round(
      Math.max(54, Math.min(metrics.renderWidth * 0.52, metrics.screenPxPerDegree * 10))
    );
    this._ring.style.width = `${spanPx}px`;
    if (this._fovTag) {
      this._fovTag.textContent = `10° · ${metrics.fovDeg}° FOV`;
    }
  }

  unmount() {
    this._el = null;
    this._ring = null;
    this._fovTag = null;
  }
}
