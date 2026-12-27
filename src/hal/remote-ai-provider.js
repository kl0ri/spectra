/**
 * Frontend Interchangeable AI Provider Client for SPECTRA Visual Intelligence.
 *
 * Communicates with the secure backend proxy (`/api/vision/query` & `/api/health`)
 * so API keys are never stored or exposed in the browser. Supports SSE streaming
 * of live backend stages, progressive answer text, and real search sources.
 */
export class RemoteVisualAIProvider {
  constructor({ getEndpointUrl }) {
    this.id = 'remote-visual-ai';
    this.name = 'SPECTRA Secure AI Backend';
    this._getEndpointUrl = getEndpointUrl;
    this._lastHealth = null;
  }

  _resolveUrl(path) {
    const raw = (this._getEndpointUrl?.() || '').trim().replace(/\/$/, '');
    return raw ? `${raw}${path}` : path;
  }

  async checkHealth() {
    try {
      const res = await fetch(this._resolveUrl('/api/health'), {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        this._lastHealth = { reachable: false, configured: false, reason: `HTTP ${res.status}` };
        return this._lastHealth;
      }
      const data = await res.json();
      this._lastHealth = {
        reachable: true,
        configured: Boolean(data.configured),
        activeProvider: data.activeProvider || null,
        availableProviders: data.availableProviders || [],
      };
      return this._lastHealth;
    } catch {
      this._lastHealth = {
        reachable: false,
        configured: false,
        reason: 'Backend unreachable',
      };
      return this._lastHealth;
    }
  }

  getLastHealth() {
    return this._lastHealth;
  }

  /**
   * Submits an authorized camera frame + natural question to the backend and streams SSE events.
   */
  async queryVisual({ imageBase64, mimeType = 'image/jpeg', question, history = [], onStage, onDelta, signal }) {
    const url = this._resolveUrl('/api/vision/query');
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          imageBase64,
          mimeType,
          question,
          history,
        }),
        signal,
      });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      throw new Error(
        'Visual Intelligence backend is not connected. Configure a Backend URL in System settings or run the SPECTRA server.'
      );
    }

    const contentType = response.headers.get('content-type') || '';

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        if (contentType.includes('application/json')) {
          const errJson = await response.json();
          detail = errJson.hint ? `${errJson.error} ${errJson.hint}` : (errJson.error || detail);
        } else if (response.status === 404 || response.status === 405) {
          detail =
            'Static host detected (no backend API here). Set your HTTPS Backend URL in System → Visual Intelligence Backend.';
        }
      } catch {
        // Keep HTTP status fallback
      }
      throw new Error(detail);
    }

    if (!response.body || !contentType.includes('text/event-stream')) {
      throw new Error('Unexpected response from Visual Intelligence backend (expected SSE stream).');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResult = null;
    let accumulated = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const rawBlock = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        const dataLines = rawBlock
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim());
        if (!dataLines.length) continue;

        let evt;
        try {
          evt = JSON.parse(dataLines.join('\n'));
        } catch {
          continue;
        }

        if (evt.type === 'stage') {
          onStage?.(evt);
        } else if (evt.type === 'delta' && typeof evt.text === 'string') {
          accumulated += evt.text;
          onDelta?.(evt.text, accumulated);
        } else if (evt.type === 'done') {
          finalResult = evt;
        } else if (evt.type === 'error') {
          throw new Error(evt.message || 'Visual analysis failed.');
        }
      }
    }

    return (
      finalResult || {
        text: accumulated.trim(),
        sources: [],
        searchQueries: [],
        uncertain: false,
      }
    );
  }
}
