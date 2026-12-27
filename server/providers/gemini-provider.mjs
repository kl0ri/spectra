import { BackendAIProvider, SPECTRA_SYSTEM_PROMPT } from './base-provider.mjs';

/**
 * Google Gemini multimodal provider with native Google Search grounding.
 * Zero external SDK dependencies — uses built-in Node 22 fetch + SSE streaming.
 *
 * Environment variables (kept strictly on the backend):
 * - GEMINI_API_KEY (required)
 * - SPECTRA_GEMINI_MODEL (optional, defaults to 'gemini-2.5-flash')
 */
export class GeminiProvider extends BackendAIProvider {
  constructor(env = process.env) {
    super('gemini', 'Google Gemini (Multimodal + Live Search)');
    this._apiKey = env.GEMINI_API_KEY || '';
    this._model = env.SPECTRA_GEMINI_MODEL || 'gemini-2.5-flash';
    this._baseUrl = env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta';
  }

  isConfigured() {
    return Boolean(this._apiKey && this._apiKey.trim().length > 0);
  }

  async analyzeVisualQuery({ imageBase64, mimeType = 'image/jpeg', question, history = [], intent, emit, signal }) {
    if (!this.isConfigured()) {
      throw new Error('GEMINI_API_KEY is not configured on the backend server.');
    }

    const contents = [];
    for (const turn of history.slice(-6)) {
      if (!turn?.text) continue;
      contents.push({
        role: turn.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(turn.text) }],
      });
    }

    const userParts = [];
    if (imageBase64) {
      userParts.push({
        inline_data: {
          mime_type: mimeType,
          data: imageBase64,
        },
      });
    }
    userParts.push({ text: question });
    contents.push({ role: 'user', parts: userParts });

    const body = {
      system_instruction: {
        parts: [{ text: SPECTRA_SYSTEM_PROMPT }],
      },
      contents,
      generationConfig: {
        temperature: 0.35,
        maxOutputTokens: 700,
      },
    };

    // Enable real Google Search grounding for shopping, pricing, and factual lookups
    if (intent?.needsLiveSearch) {
      body.tools = [{ google_search: {} }];
    }

    emit({
      type: 'stage',
      stage: intent?.isTranslation ? 'recognizing_text' : 'analyzing',
      label: intent?.isTranslation ? 'Recognising text & visual context' : 'Identifying visual features',
      evidence: imageBase64 ? 'Multimodal optical frame attached' : 'Conversational follow-up',
    });

    const endpoint = `${this._baseUrl}/models/${encodeURIComponent(this._model)}:streamGenerateContent?alt=sse`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': this._apiKey,
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`Gemini API returned HTTP ${response.status}: ${errText.slice(0, 220)}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    const seenSources = new Map();
    const searchQueries = new Set();
    let emittedSearchStage = false;
    let emittedCompareStage = false;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const rawEvent = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        const dataLines = rawEvent
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trim());
        if (dataLines.length === 0) continue;

        const payloadStr = dataLines.join('\n');
        if (!payloadStr || payloadStr === '[DONE]') continue;

        let chunk;
        try {
          chunk = JSON.parse(payloadStr);
        } catch {
          continue;
        }

        const candidate = chunk?.candidates?.[0];
        const grounding = candidate?.groundingMetadata;

        // Emit authentic search stages only when real grounding queries/chunks occur
        if (grounding?.webSearchQueries?.length) {
          for (const q of grounding.webSearchQueries) searchQueries.add(q);
          if (!emittedSearchStage) {
            emittedSearchStage = true;
            emit({
              type: 'stage',
              stage: 'searching',
              label: intent?.isShopping ? 'Searching live listings & prices' : 'Searching live sources',
              evidence: `Query: "${grounding.webSearchQueries[0]}"`,
            });
          }
        }

        if (grounding?.groundingChunks?.length) {
          for (const gChunk of grounding.groundingChunks) {
            const web = gChunk?.web;
            if (web?.uri && !seenSources.has(web.uri)) {
              let domain = '';
              try {
                domain = new URL(web.uri).hostname.replace(/^www\./, '');
              } catch {
                domain = web.title || 'Source';
              }
              seenSources.set(web.uri, {
                title: web.title || domain,
                url: web.uri,
                domain,
              });
            }
          }
          if (seenSources.size > 0 && !emittedCompareStage) {
            emittedCompareStage = true;
            emit({
              type: 'stage',
              stage: 'comparing',
              label: intent?.isShopping ? 'Comparing listings & sources' : 'Verifying matched sources',
              evidence: `${seenSources.size} live ${seenSources.size === 1 ? 'source' : 'sources'} found`,
            });
          }
        }

        const parts = candidate?.content?.parts || [];
        for (const part of parts) {
          if (typeof part.text === 'string' && part.text.length > 0) {
            fullText += part.text;
            emit({ type: 'delta', text: part.text });
          }
        }
      }
    }

    const sources = Array.from(seenSources.values()).slice(0, 6);
    emit({
      type: 'done',
      provider: this.id,
      model: this._model,
      text: fullText.trim(),
      sources,
      searchQueries: Array.from(searchQueries),
      uncertain: /\b(uncertain|unsure|hard to tell|cannot confirm|ambiguous|blurry|unclear|might be|could be)\b/i.test(fullText),
    });
  }
}
