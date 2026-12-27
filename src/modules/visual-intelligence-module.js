import { scanCameraTarget, DEFAULT_CENTER_BOUNDS } from '../vision/target-analyzer.js';

/**
 * Splits a SPECTRA AI response cleanly into:
 * - line1: primary identification / headline
 * - line2: highest-utility immediate answer (price, translation, summary)
 * - details: remaining expandable context
 */
export function parseStructuredAnswer(rawText = '') {
  const cleaned = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/^#+\s*/gm, '')
    .trim();

  if (!cleaned) {
    return { line1: '', line2: '', details: '' };
  }

  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const line1 = lines[0] || '';
  const line2 = lines[1] || '';
  const details = lines.slice(2).join('\n\n');
  return { line1, line2, details };
}

/**
 * SPECTRA Voice-Controlled Visual Intelligence Module.
 *
 * Orchestrates the complete optical state machine:
 *   idle -> listening -> targeting -> scanning -> analyzing -> answering -> idle
 *
 * Renders directly inside the hardware-independent DisplayInterface surface
 * (works seamlessly in both Full-Screen AR and Monocular Simulator modes).
 */
export class VisualIntelligenceModule {
  constructor() {
    this.id = 'visual-intelligence';
    this.name = 'Visual Intelligence & Voice';
    this.category = 'Multimodal AI';
    this.description = 'Push-to-talk optical scanning, live grounded answers, and conversational follow-ups.';
    this.requires = ['CameraInterface', 'DisplayInterface', 'WebVoiceController', 'AIInterface("vision")'];
    this.defaultEnabled = true;

    this._state = 'idle';
    this._runtime = null;
    this._container = null;
    this._unsubs = [];

    this._history = []; // [{ role: 'user'|'assistant', text: string }]
    this._activeAbort = null;
    this._autoMinTimer = null;
    this._scanRaf = null;
    this._particles = [];
    this._scanPhase = 0;

    this._lastResult = null;
    this._expanded = false;
    this._minimised = false;
  }

  getState() {
    return this._state;
  }

  getHistory() {
    return this._history.slice();
  }

  mount(container, runtime) {
    this._container = container;
    this._runtime = runtime;

    container.innerHTML = `
      <!-- Adaptive Optical Target & Scanning Layer -->
      <div class="vi-target-layer" data-role="target-layer" aria-hidden="true">
        <div class="vi-track-box" data-role="track-box">
          <span class="vi-bracket tl"></span>
          <span class="vi-bracket tr"></span>
          <span class="vi-bracket bl"></span>
          <span class="vi-bracket br"></span>
          <canvas class="vi-scan-canvas" data-role="scan-canvas"></canvas>
          <div class="vi-focus-pill" data-role="focus-pill">CENTER TARGET</div>
        </div>
      </div>

      <!-- Live Processing Stage Strip (non-obstructive upper optical zone) -->
      <div class="vi-stage-strip" data-role="stage-strip" hidden>
        <div class="vi-stage-main">
          <span class="vi-stage-dot" aria-hidden="true"></span>
          <div class="vi-stage-copy">
            <span class="vi-stage-label" data-role="stage-label">Capturing optical frame</span>
            <span class="vi-stage-evidence" data-role="stage-evidence"></span>
          </div>
          <button class="vi-mini-close" type="button" data-action="cancel-query" aria-label="Cancel analysis">✕</button>
        </div>
        <div class="vi-stage-bar" aria-hidden="true"><span class="vi-stage-bar-fill"></span></div>
      </div>

      <!-- Live Speech Transcription Ribbon -->
      <div class="vi-transcript-ribbon" data-role="transcript-ribbon" hidden>
        <div class="vi-wave-inline" data-role="wave-inline" aria-hidden="true">
          <span></span><span></span><span></span><span></span><span></span>
        </div>
        <p class="vi-transcript-text" data-role="transcript-text">Listening…</p>
      </div>

      <!-- Translucent Floating Results Overlay -->
      <article class="vi-result-card" data-role="result-card" data-expanded="false" hidden aria-live="polite">
        <div class="vi-result-header">
          <div class="vi-result-meta">
            <span class="vi-result-tag" data-role="result-tag">OPTICAL INSIGHT</span>
            <span class="vi-uncertain-badge" data-role="uncertain-badge" hidden>UNCERTAIN</span>
            <span class="vi-context-badge" data-role="context-badge" hidden></span>
          </div>
          <div class="vi-result-actions">
            <button class="vi-icon-btn" type="button" data-action="speak-result" aria-label="Speak answer" title="Speak answer">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                <path d="M11 5L6 9H3v6h3l5 4V5z" />
                <path d="M15.5 8.5a5 5 0 010 7M18.5 5.5a9 9 0 010 13" />
              </svg>
            </button>
            <button class="vi-icon-btn" type="button" data-action="clear-context" aria-label="New conversation" title="Clear follow-up context" hidden>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                <path d="M4 12a8 8 0 101.8-5.1L4 9" />
                <path d="M4 4v5h5" />
              </svg>
            </button>
            <button class="vi-icon-btn" type="button" data-action="dismiss-result" aria-label="Dismiss result" title="Dismiss">✕</button>
          </div>
        </div>

        <p class="vi-headline" data-role="result-line1"></p>
        <p class="vi-subline" data-role="result-line2"></p>

        <div class="vi-details" data-role="result-details" hidden></div>
        <div class="vi-sources" data-role="result-sources" hidden></div>

        <div class="vi-result-footer" data-role="result-footer">
          <button class="vi-expand-btn" type="button" data-action="toggle-expand" hidden>
            <span data-role="expand-label">More details</span>
            <span class="vi-chevron" aria-hidden="true">⌄</span>
          </button>
          <span class="vi-provider-caption" data-role="provider-caption"></span>
        </div>
      </article>

      <!-- Auto-Minimised Optical Pill -->
      <button class="vi-minimised-pill" type="button" data-role="minimised-pill" data-action="restore-result" hidden>
        <span class="vi-min-dot" aria-hidden="true"></span>
        <span class="vi-min-text" data-role="minimised-text"></span>
        <span class="vi-min-hint">EXPAND</span>
      </button>
    `;

    this._cacheNodes();
    this._bindEvents();
    this._setState('idle');
  }

  _cacheNodes() {
    const q = (sel) => this._container.querySelector(sel);
    this.$ = {
      targetLayer: q('[data-role="target-layer"]'),
      trackBox: q('[data-role="track-box"]'),
      scanCanvas: q('[data-role="scan-canvas"]'),
      focusPill: q('[data-role="focus-pill"]'),
      stageStrip: q('[data-role="stage-strip"]'),
      stageLabel: q('[data-role="stage-label"]'),
      stageEvidence: q('[data-role="stage-evidence"]'),
      transcriptRibbon: q('[data-role="transcript-ribbon"]'),
      waveInline: q('[data-role="wave-inline"]'),
      transcriptText: q('[data-role="transcript-text"]'),
      resultCard: q('[data-role="result-card"]'),
      resultTag: q('[data-role="result-tag"]'),
      uncertainBadge: q('[data-role="uncertain-badge"]'),
      contextBadge: q('[data-role="context-badge"]'),
      resultLine1: q('[data-role="result-line1"]'),
      resultLine2: q('[data-role="result-line2"]'),
      resultDetails: q('[data-role="result-details"]'),
      resultSources: q('[data-role="result-sources"]'),
      expandBtn: q('[data-action="toggle-expand"]'),
      expandLabel: q('[data-role="expand-label"]'),
      clearCtxBtn: q('[data-action="clear-context"]'),
      providerCaption: q('[data-role="provider-caption"]'),
      minimisedPill: q('[data-role="minimised-pill"]'),
      minimisedText: q('[data-role="minimised-text"]'),
    };
  }

  _bindEvents() {
    const bus = this._runtime.bus;

    this._container.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'cancel-query') this.cancelActiveQuery();
      if (action === 'dismiss-result') this.dismissResult();
      if (action === 'toggle-expand') this._toggleExpand();
      if (action === 'restore-result') this._restoreMinimised();
      if (action === 'clear-context') this.clearConversation();
      if (action === 'speak-result') this._speakLastResult();
    });

    this._unsubs.push(
      bus.on('voice:state', ({ listening }) => {
        if (listening) {
          this._clearAutoMinimise();
          this.cancelActiveQuery({ silent: true });
          this._setTrackBounds(DEFAULT_CENTER_BOUNDS, 'AIM AT TARGET');
          this._setState('listening');
          this.$.transcriptRibbon.hidden = false;
          this.$.transcriptText.innerHTML = '<span class="vi-interim">Listening…</span>';
        } else {
          this.$.transcriptRibbon.hidden = true;
        }
      }),

      bus.on('voice:transcript', ({ finalText, interimText }) => {
        if (!this.$.transcriptText) return;
        if (!finalText && !interimText) {
          this.$.transcriptText.innerHTML = '<span class="vi-interim">Listening…</span>';
          return;
        }
        const safeFinal = this._escapeHtml(finalText);
        const safeInterim = this._escapeHtml(interimText);
        this.$.transcriptText.innerHTML =
          `${safeFinal ? `<span class="vi-final">${safeFinal}</span>` : ''}` +
          `${safeFinal && safeInterim ? ' ' : ''}` +
          `${safeInterim ? `<span class="vi-interim">${safeInterim}</span>` : ''}`;
      }),

      bus.on('voice:level', ({ level, bars }) => {
        this._renderWaveBars(level, bars);
      }),

      bus.on('voice:cancelled', () => {
        if (this._state === 'listening') {
          this._setState(this._lastResult && !this._minimised ? 'answering' : 'idle');
        }
      }),

      bus.on('voice:error', ({ message }) => {
        this._setState('idle');
        this._showNoticeCard('Voice Unavailable', message, { isError: true });
      }),

      bus.on('voice:complete', ({ transcript }) => {
        this.submitQuestion(transcript, { source: 'voice' });
      }),

      bus.on('vi:submit-text', ({ question }) => {
        if (question && question.trim()) {
          this.submitQuestion(question.trim(), { source: 'text' });
        }
      }),

      bus.on('runtime:suspended', () => {
        this.cancelActiveQuery({ silent: true });
        this._stopScanCanvas();
      })
    );
  }

  /**
   * Executes the full authorized optical intelligence pipeline:
   *   targeting -> scanning (real Sobel boundary + focus check) -> analyzing (SSE) -> answering
   */
  async submitQuestion(question, { source = 'voice' } = {}) {
    const cleanQ = String(question || '').trim();
    if (!cleanQ) return;

    this._clearAutoMinimise();
    this.cancelActiveQuery({ silent: true });
    this._runtime.hal.voice?.stopSpeaking?.();

    const aiProvider = this._runtime.hal.ai?.getProvider?.('vision');
    if (!aiProvider) {
      this._showNoticeCard('AI Provider Unbound', 'No visual intelligence provider is registered.');
      return;
    }

    // 1. TARGETING: Capture authorized live camera frame right at submission time
    this._setState('targeting');
    this._setStage('Capturing optical frame', source === 'voice' ? `"${cleanQ}"` : 'Processing typed query');

    const camera = this._runtime.hal.camera;
    const captureCanvas = camera?.captureFrame?.(1024) || null;
    let imageBase64 = null;
    let frameDesc = 'No live camera frame (text-only query)';

    if (captureCanvas) {
      const dataUrl = captureCanvas.toDataURL('image/jpeg', 0.82);
      imageBase64 = dataUrl.split(',')[1] || null;
      frameDesc = `Frame ${captureCanvas.width}×${captureCanvas.height}`;
    }

    // 2. SCANNING: Run genuine local Sobel edge-contrast boundary & sharpness check
    this._setState('scanning');
    this._startScanCanvas();

    const scan = scanCameraTarget(camera);
    const focusLabel = !scan.hasFrame
      ? 'CENTER TARGET'
      : scan.found
        ? `BOUNDARY LOCK · ${scan.focusState.toUpperCase()}`
        : `CENTER TARGET · ${scan.focusState.toUpperCase()}`;

    this._setTrackBounds(scan.bounds, scan.isLowLight ? `${focusLabel} · LOW LIGHT` : focusLabel);
    this._setStage(
      'Analysing visual boundaries',
      scan.hasFrame
        ? `${frameDesc} · ${scan.found ? 'Subject boundary detected' : 'Center optical zone'} (${scan.focusState})`
        : frameDesc
    );

    // Brief 240ms visual lock settle so boundary brackets smoothly animate before streaming starts
    await new Promise((r) => setTimeout(r, 240));

    // 3. ANALYZING: Submit frame + natural question + session history to secure backend
    this._setState('analyzing');
    this._setStage('Connecting to Visual Intelligence', frameDesc);

    const abortController = new AbortController();
    this._activeAbort = abortController;

    let startedStreaming = false;
    let streamedText = '';

    try {
      const result = await aiProvider.queryVisual({
        imageBase64,
        mimeType: 'image/jpeg',
        question: cleanQ,
        history: this._history.slice(-6),
        signal: abortController.signal,
        onStage: (evt) => {
          if (abortController.signal.aborted) return;
          this._setStage(evt.label || 'Analysing visual features', evt.evidence || '');
        },
        onDelta: (_delta, fullSoFar) => {
          if (abortController.signal.aborted) return;
          streamedText = fullSoFar;
          if (!startedStreaming) {
            startedStreaming = true;
            this._setState('answering');
            this._stopScanCanvas();
          }
          this._renderAnswerCard({
            question: cleanQ,
            text: streamedText,
            sources: [],
            uncertain: false,
            streaming: true,
          });
        },
      });

      if (abortController.signal.aborted) return;
      this._activeAbort = null;
      this._stopScanCanvas();

      const finalText = (result?.text || streamedText || '').trim();
      if (!finalText) {
        throw new Error('The AI provider returned an empty response.');
      }

      // Preserve conversational context for natural follow-up questions
      this._history.push({ role: 'user', text: cleanQ });
      this._history.push({ role: 'assistant', text: finalText });
      if (this._history.length > 12) {
        this._history = this._history.slice(-12);
      }

      this._lastResult = {
        question: cleanQ,
        text: finalText,
        sources: Array.isArray(result?.sources) ? result.sources : [],
        uncertain: Boolean(result?.uncertain),
        provider: result?.provider || '',
        model: result?.model || '',
      };

      this._setState('answering');
      this._renderAnswerCard({ ...this._lastResult, streaming: false });
      this._scheduleAutoMinimise();

      // Optional spoken response if enabled by user
      const viPrefs = this._runtime.storage.getSection('visualIntelligence');
      if (viPrefs?.spokenResponses) {
        this._speakLastResult();
      }
    } catch (err) {
      if (err?.name === 'AbortError') return;
      this._activeAbort = null;
      this._stopScanCanvas();
      this._setState('idle');
      this._showNoticeCard('Visual Intelligence', err?.message || 'Unable to complete visual analysis.', {
        isError: true,
      });
    }
  }

  cancelActiveQuery({ silent = false } = {}) {
    if (this._activeAbort) {
      this._activeAbort.abort();
      this._activeAbort = null;
    }
    this._stopScanCanvas();
    if (!silent) {
      this._setState('idle');
    }
  }

  dismissResult() {
    this._clearAutoMinimise();
    this._runtime.hal.voice?.stopSpeaking?.();
    this._lastResult = null;
    this._expanded = false;
    this._minimised = false;
    this.$.resultCard.hidden = true;
    this.$.minimisedPill.hidden = true;
    if (this._state === 'answering') {
      this._setState('idle');
    }
  }

  clearConversation() {
    this._history = [];
    this.$.contextBadge.hidden = true;
    this.$.clearCtxBtn.hidden = true;
    this._runtime.bus.emit('ui:toast', { message: 'Conversation Context Cleared' });
  }

  _setState(next) {
    this._state = next;
    if (typeof document !== 'undefined') {
      document.body.dataset.viState = next;
    }

    const showStage = next === 'targeting' || next === 'scanning' || next === 'analyzing';
    if (this.$.stageStrip) {
      this.$.stageStrip.hidden = !showStage;
    }

    if (next === 'idle') {
      this._stopScanCanvas();
    }

    this._runtime?.bus?.emit('vi:state', { state: next });
  }

  _setStage(label, evidence = '') {
    if (this.$.stageLabel) this.$.stageLabel.textContent = label;
    if (this.$.stageEvidence) {
      this.$.stageEvidence.textContent = evidence;
      this.$.stageEvidence.hidden = !evidence;
    }
  }

  _setTrackBounds(bounds, label) {
    if (!this.$.trackBox) return;
    const b = bounds || DEFAULT_CENTER_BOUNDS;
    this.$.trackBox.style.left = `${(b.x * 100).toFixed(1)}%`;
    this.$.trackBox.style.top = `${(b.y * 100).toFixed(1)}%`;
    this.$.trackBox.style.width = `${(b.width * 100).toFixed(1)}%`;
    this.$.trackBox.style.height = `${(b.height * 100).toFixed(1)}%`;
    if (this.$.focusPill && label) {
      this.$.focusPill.textContent = label;
    }
  }

  _renderAnswerCard({ question, text, sources = [], uncertain = false, provider = '', model = '', streaming = false }) {
    const parsed = parseStructuredAnswer(text);
    this._minimised = false;
    this.$.minimisedPill.hidden = true;
    this.$.resultCard.hidden = false;
    this.$.resultCard.dataset.error = 'false';
    this.$.resultCard.dataset.streaming = String(streaming);

    this.$.resultTag.textContent = question.length > 34 ? `${question.slice(0, 34)}…` : question;
    this.$.uncertainBadge.hidden = !uncertain;

    const turns = Math.floor(this._history.length / 2);
    if (turns > 1) {
      this.$.contextBadge.textContent = `TURN ${turns}`;
      this.$.contextBadge.hidden = false;
      this.$.clearCtxBtn.hidden = false;
    } else {
      this.$.contextBadge.hidden = true;
      this.$.clearCtxBtn.hidden = turns === 0;
    }

    this.$.resultLine1.textContent = parsed.line1 || 'Analysing…';
    this.$.resultLine2.textContent = parsed.line2;
    this.$.resultLine2.hidden = !parsed.line2;

    const hasDetails = Boolean(parsed.details);
    this.$.resultDetails.textContent = parsed.details;
    this.$.expandBtn.hidden = !hasDetails;
    this.$.resultDetails.hidden = !hasDetails || !this._expanded;
    this.$.resultCard.dataset.expanded = String(this._expanded && hasDetails);
    this.$.expandLabel.textContent = this._expanded ? 'Show less' : 'More details';

    // Real clickable live search / product sources
    if (sources.length > 0) {
      this.$.resultSources.hidden = false;
      this.$.resultSources.innerHTML = sources
        .map(
          (src) => `
            <a class="vi-source-chip" href="${this._escapeAttr(src.url)}" target="_blank" rel="noopener noreferrer">
              <span class="vi-source-domain">${this._escapeHtml(src.domain || 'Source')}</span>
              <span class="vi-source-title">${this._escapeHtml(src.title || src.url)}</span>
              <span class="vi-source-ext" aria-hidden="true">↗</span>
            </a>
          `
        )
        .join('');
    } else {
      this.$.resultSources.hidden = true;
      this.$.resultSources.innerHTML = '';
    }

    if (streaming) {
      this.$.providerCaption.textContent = 'Streaming…';
    } else if (provider) {
      this.$.providerCaption.textContent = model ? `${provider} · ${model}` : provider;
    } else {
      this.$.providerCaption.textContent = '';
    }
  }

  _showNoticeCard(title, detail, { isError = false } = {}) {
    this._clearAutoMinimise();
    this._minimised = false;
    this._expanded = false;
    this.$.minimisedPill.hidden = true;
    this.$.resultCard.hidden = false;
    this.$.resultCard.dataset.error = String(isError);
    this.$.resultCard.dataset.streaming = 'false';
    this.$.resultCard.dataset.expanded = 'false';
    this.$.resultTag.textContent = isError ? 'SYSTEM NOTICE' : 'OPTICAL INSIGHT';
    this.$.uncertainBadge.hidden = true;
    this.$.contextBadge.hidden = true;
    this.$.clearCtxBtn.hidden = true;
    this.$.resultLine1.textContent = title;
    this.$.resultLine2.textContent = detail;
    this.$.resultLine2.hidden = !detail;
    this.$.resultDetails.hidden = true;
    this.$.resultSources.hidden = true;
    this.$.expandBtn.hidden = true;
    this.$.providerCaption.textContent = '';
  }

  _toggleExpand() {
    this._expanded = !this._expanded;
    this.$.resultDetails.hidden = !this._expanded;
    this.$.resultCard.dataset.expanded = String(this._expanded);
    this.$.expandLabel.textContent = this._expanded ? 'Show less' : 'More details';
    if (this._expanded) {
      this._clearAutoMinimise();
    } else {
      this._scheduleAutoMinimise();
    }
  }

  _scheduleAutoMinimise() {
    this._clearAutoMinimise();
    const secs = Number(this._runtime?.storage?.getSection?.('visualIntelligence')?.autoMinimiseSec ?? 15);
    if (!secs || secs <= 0 || this._expanded) return;

    this._autoMinTimer = setTimeout(() => {
      if (this._state !== 'answering' || this._expanded || !this._lastResult) return;
      this._minimised = true;
      const parsed = parseStructuredAnswer(this._lastResult.text);
      this.$.resultCard.hidden = true;
      this.$.minimisedText.textContent = parsed.line1 || 'Last result';
      this.$.minimisedPill.hidden = false;
      this._setState('idle');
    }, secs * 1000);
  }

  _clearAutoMinimise() {
    if (this._autoMinTimer) {
      clearTimeout(this._autoMinTimer);
      this._autoMinTimer = null;
    }
  }

  _restoreMinimised() {
    if (!this._lastResult) return;
    this._minimised = false;
    this.$.minimisedPill.hidden = true;
    this.$.resultCard.hidden = false;
    this._setState('answering');
    this._scheduleAutoMinimise();
  }

  _speakLastResult() {
    if (!this._lastResult?.text) return;
    const parsed = parseStructuredAnswer(this._lastResult.text);
    const spoken = [parsed.line1, parsed.line2].filter(Boolean).join('. ');
    this._runtime.hal.voice?.speak?.(spoken || this._lastResult.text);
  }

  _renderWaveBars(level = 0, bars = null) {
    if (!this.$.waveInline) return;
    const spans = this.$.waveInline.children;
    for (let i = 0; i < spans.length; i++) {
      const v = Array.isArray(bars) && typeof bars[i] === 'number'
        ? Math.max(0.18, Math.min(1, bars[i] * 1.4))
        : Math.max(0.18, Math.min(1, level * (0.65 + ((i % 2) * 0.35 + Math.sin(Date.now() * 0.012 + i) * 0.2))));
      spans[i].style.transform = `scaleY(${v.toFixed(2)})`;
    }
  }

  /**
   * Lightweight precision optical scan beam & subtle micro-particles.
   * Runs ONLY during `scanning` and `analyzing` states; zero rAF work when idle.
   */
  _startScanCanvas() {
    if (this._scanRaf !== null || !this.$.scanCanvas) return;
    const canvas = this.$.scanCanvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    this._particles = Array.from({ length: 12 }, (_, idx) => ({
      x: 0.08 + ((idx * 0.077) % 0.84),
      yOffset: (idx % 3) * 0.035 - 0.035,
      size: idx % 3 === 0 ? 1.8 : 1.1,
      alpha: 0.32 + (idx % 4) * 0.14,
      drift: (idx % 2 === 0 ? 1 : -1) * 0.0014,
    }));
    this._scanPhase = 0;

    const draw = () => {
      if (this._state !== 'scanning' && this._state !== 'analyzing') {
        this._stopScanCanvas();
        return;
      }

      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      ctx.clearRect(0, 0, w, h);
      this._scanPhase = (this._scanPhase + 0.014) % 2;
      const yNorm = this._scanPhase <= 1 ? this._scanPhase : 2 - this._scanPhase;
      const beamY = yNorm * h;

      // Delicate optical glow band behind scan line
      const bandGrad = ctx.createLinearGradient(0, beamY - 24 * dpr, 0, beamY + 24 * dpr);
      bandGrad.addColorStop(0, 'rgba(242, 244, 247, 0)');
      bandGrad.addColorStop(0.5, 'rgba(229, 169, 59, 0.12)');
      bandGrad.addColorStop(1, 'rgba(242, 244, 247, 0)');
      ctx.fillStyle = bandGrad;
      ctx.fillRect(0, beamY - 24 * dpr, w, 48 * dpr);

      // Razor-thin optical sweep hairline
      const lineGrad = ctx.createLinearGradient(0, 0, w, 0);
      lineGrad.addColorStop(0, 'rgba(242, 244, 247, 0)');
      lineGrad.addColorStop(0.2, 'rgba(242, 244, 247, 0.65)');
      lineGrad.addColorStop(0.5, 'rgba(229, 169, 59, 0.85)');
      lineGrad.addColorStop(0.8, 'rgba(242, 244, 247, 0.65)');
      lineGrad.addColorStop(1, 'rgba(242, 244, 247, 0)');
      ctx.fillStyle = lineGrad;
      ctx.fillRect(0, beamY, w, Math.max(1, 1.2 * dpr));

      // Subtle optical telemetry particles riding near the scan plane
      for (const p of this._particles) {
        p.x += p.drift;
        if (p.x < 0.06 || p.x > 0.94) p.drift *= -1;
        const py = beamY + p.yOffset * h;
        if (py < 4 || py > h - 4) continue;
        ctx.beginPath();
        ctx.arc(p.x * w, py, p.size * dpr, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(242, 244, 247, ${p.alpha})`;
        ctx.fill();
      }

      this._scanRaf = requestAnimationFrame(draw);
    };

    this._scanRaf = requestAnimationFrame(draw);
  }

  _stopScanCanvas() {
    if (this._scanRaf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._scanRaf);
      this._scanRaf = null;
    }
    if (this.$.scanCanvas) {
      const ctx = this.$.scanCanvas.getContext('2d');
      ctx?.clearRect(0, 0, this.$.scanCanvas.width, this.$.scanCanvas.height);
    }
  }

  _escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  _escapeAttr(str) {
    try {
      const u = new URL(str);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return '#';
      return u.href.replace(/"/g, '&quot;');
    } catch {
      return '#';
    }
  }

  unmount() {
    this.cancelActiveQuery({ silent: true });
    this._clearAutoMinimise();
    for (const off of this._unsubs) off();
    this._unsubs = [];
    this._setState('idle');
    this._container = null;
  }
}
