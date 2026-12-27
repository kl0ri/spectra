/**
 * Optical Horizon & Compass Module.
 *
 * Driven purely by real DeviceOrientation IMU frames and calibrated dynamically
 * to the DisplayInterface's angular pixels-per-degree (screenPxPerDegree).
 */
export class OpticalHorizonModule {
  constructor() {
    this.id = 'optical-horizon';
    this.name = 'Optical Horizon & Compass';
    this.category = 'Spatial Telemetry';
    this.description = 'IMU-stabilised pitch/roll horizon line and angular azimuth tape.';
    this.requires = ['DisplayInterface', 'SensorInterface'];
    this.defaultEnabled = true;

    this._el = null;
    this._horizonRig = null;
    this._pitchReadout = null;
    this._compassRibbon = null;
    this._pxPerDeg = 8;
  }

  mount(container) {
    this._el = container;
    container.innerHTML = `
      <div class="compass-window" aria-hidden="true">
        <div class="compass-caret"></div>
        <div class="compass-ribbon" data-role="compass-ribbon"></div>
      </div>
      <div class="horizon-stage" aria-hidden="true">
        <div class="horizon-rig" data-role="horizon-rig">
          <div class="horizon-ladder horizon-ladder--up">
            <span class="ladder-bar"></span>
            <span class="ladder-label">+10</span>
            <span class="ladder-bar"></span>
          </div>
          <div class="horizon-line">
            <span class="horizon-wing"></span>
            <span class="horizon-gap"></span>
            <span class="horizon-wing"></span>
          </div>
          <div class="horizon-ladder horizon-ladder--down">
            <span class="ladder-bar"></span>
            <span class="ladder-label">-10</span>
            <span class="ladder-bar"></span>
          </div>
        </div>
        <span class="pitch-readout" data-role="pitch-readout">0.0°</span>
      </div>
    `;

    this._horizonRig = container.querySelector('[data-role="horizon-rig"]');
    this._pitchReadout = container.querySelector('[data-role="pitch-readout"]');
    this._compassRibbon = container.querySelector('[data-role="compass-ribbon"]');
    this._buildCompassTicks();
  }

  _buildCompassTicks() {
    if (!this._compassRibbon) return;
    // Render -180°..540° (720° span) in 15° steps for seamless wraparound scrolling
    const cardinals = { 0: 'N', 90: 'E', 180: 'S', 270: 'W', 360: 'N', 450: 'E', 540: 'S', '-90': 'W', '-180': 'S' };
    const frag = document.createDocumentFragment();
    for (let deg = -180; deg <= 540; deg += 15) {
      const tick = document.createElement('div');
      const isMajor = deg % 45 === 0;
      tick.className = isMajor ? 'compass-tick compass-tick--major' : 'compass-tick';
      tick.dataset.deg = String(deg);
      const label = cardinals[deg] ?? (deg % 45 === 0 ? String(((deg % 360) + 360) % 360) : '');
      tick.innerHTML = `<span class="tick-mark"></span>${label ? `<span class="tick-label">${label}</span>` : ''}`;
      frag.appendChild(tick);
    }
    this._compassRibbon.innerHTML = '';
    this._compassRibbon.appendChild(frag);
    this._layoutCompassTicks();
  }

  _layoutCompassTicks() {
    if (!this._compassRibbon) return;
    const stepPx = Math.max(18, Math.min(48, this._pxPerDeg * 3.2));
    this._compassStepPx = stepPx; // px per 15°
    const ticks = this._compassRibbon.children;
    for (let i = 0; i < ticks.length; i++) {
      const deg = Number(ticks[i].dataset.deg);
      ticks[i].style.transform = `translate3d(${(deg / 15) * stepPx}px, 0, 0)`;
    }
  }

  onDisplayChange(metrics) {
    if (!metrics || !this._el) return;
    this._pxPerDeg = Math.max(3, Math.min(20, metrics.screenPxPerDegree * 0.45));
    const isCompact = metrics.renderHeight < 240;
    this._el.dataset.compact = String(isCompact);
    // Position ±10° pitch ladder marks according to live simulated FoV and viewport height
    const maxOffset = Math.max(24, Math.floor(metrics.renderHeight * 0.22));
    const tenDegPx = Math.round(Math.max(24, Math.min(maxOffset, 96, this._pxPerDeg * 10)));
    this._el.style.setProperty('--pitch-10deg-px', `${tenDegPx}px`);
    this._layoutCompassTicks();
  }

  onSensorFrame(frame) {
    if (!frame || !this._horizonRig) return;

    const isLive = frame.status === 'active';
    this._el.dataset.sensorLive = String(isLive);

    const pitch = Number(frame.pitch) || 0;
    const roll = Number(frame.roll) || 0;
    const clampedShift = Math.max(-72, Math.min(72, pitch * (this._pxPerDeg * 0.65)));

    this._horizonRig.style.transform = `translate3d(0, ${clampedShift.toFixed(1)}px, 0) rotate(${(-roll).toFixed(1)}deg)`;

    if (this._pitchReadout) {
      const sign = pitch > 0.4 ? '+' : '';
      this._pitchReadout.textContent = isLive ? `${sign}${pitch.toFixed(1)}°` : '0.0°';
    }

    if (this._compassRibbon && typeof frame.heading === 'number') {
      const px = (frame.heading / 15) * (this._compassStepPx || 28);
      this._compassRibbon.style.transform = `translate3d(${(-px).toFixed(1)}px, 0, 0)`;
    }
  }

  unmount() {
    this._el = null;
    this._horizonRig = null;
    this._pitchReadout = null;
    this._compassRibbon = null;
  }
}
