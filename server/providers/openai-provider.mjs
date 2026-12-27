import { BackendAIProvider, SPECTRA_SYSTEM_PROMPT } from './base-provider.mjs';

/**
 * OpenAI-compatible multimodal provider adapter (OpenAI, OpenRouter, or local VLM).
 * Optional web search via Serper or Tavily when SERPER_API_KEY / TAVILY_API_KEY is configured.
 *
 * Environment variables (backend only):
 * - OPENAI_API_KEY (required for this provider)
 * - SPECTRA_OPENAI_MODEL (optional, defaults to 'gpt-4o-mini')
 * - SPECTRA_OPENAI_BASE_URL (optional, defaults to 'https://api.openai.com/v1')
 * - TAVILY_API_KEY (optional, enables live web/shopping search grounding)
 */
export class OpenAICompatibleProvider extends BackendAIProvider {
  constructor(env = process.env) {
    super('openai', 'OpenAI-Compatible Vision Provider');
    this._apiKey = env.OPENAI_API_KEY || '';
    this._model = env.SPECTRA_OPENAI_MODEL || 'gpt-4o-mini';
    this._baseUrl = (env.SPECTRA_OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
    this._tavilyKey = env.TAVILY_API_KEY || '';
  }

  isConfigured() {
    return Boolean(this._apiKey && this._apiKey.trim().length > 0);
  }

  async _searchTavily(query, signal) {
    if (!this._tavilyKey) return [];
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: this._tavilyKey,
        query,
        max_results: 5,
        search_depth: 'basic',
      }),
      signal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.results || []).map((r) => {
      let domain = '';
      try {
        domain = new URL(r.url).hostname.replace(/^www\./, '');
      } catch {
        domain = 'Source';
      }
      return {
        title: r.title || domain,
        url: r.url,
        domain,
        snippet: r.content?.slice(0, 220) || '',
      };
    });
  }

  async analyzeVisualQuery({ imageBase64, mimeType = 'image/jpeg', question, history = [], intent, emit, signal }) {
    if (!this.isConfigured()) {
      throw new Error('OPENAI_API_KEY is not configured on the backend server.');
    }

    emit({
      type: 'stage',
      stage: intent?.isTranslation ? 'recognizing_text' : 'analyzing',
      label: intent?.isTranslation ? 'Recognising text & visual context' : 'Identifying visual features',
      evidence: imageBase64 ? 'Multimodal optical frame attached' : 'Conversational follow-up',
    });

    let sources = [];
    let searchContext = '';

    // If shopping/live search is needed and Tavily is configured, first get visual ID then search
    if (intent?.needsLiveSearch && this._tavilyKey) {
      let searchQuery = question;
      if (imageBase64) {
        const idRes = await fetch(`${this._baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this._apiKey}`,
          },
          body: JSON.stringify({
            model: this._model,
            max_tokens: 40,
            temperature: 0.1,
            messages: [
              {
                role: 'user',
                content: [
                  {
                    type: 'text',
                    text: 'Identify the main object in the center of this image as a concise 3-6 word product search query only.',
                  },
                  {
                    type: 'image_url',
                    image_url: { url: `data:${mimeType};base64,${imageBase64}` },
                  },
                ],
              },
            ],
          }),
          signal,
        });
        if (idRes.ok) {
          const idJson = await idRes.json();
          const detected = idJson?.choices?.[0]?.message?.content?.trim();
          if (detected) {
            searchQuery = intent.isShopping ? `${detected} price buy` : `${detected} ${question}`;
          }
        }
      }

      emit({
        type: 'stage',
        stage: 'searching',
        label: intent.isShopping ? 'Searching live listings & prices' : 'Searching live sources',
        evidence: `Query: "${searchQuery.slice(0, 64)}"`,
      });

      sources = await this._searchTavily(searchQuery, signal);
      if (sources.length > 0) {
        emit({
          type: 'stage',
          stage: 'comparing',
          label: 'Comparing matched sources',
          evidence: `${sources.length} live sources matched`,
        });
        searchContext = `\n\nLive web search results:\n${sources
          .map((s, i) => `[${i + 1}] ${s.title} (${s.domain}): ${s.snippet}`)
          .join('\n')}`;
      }
    }

    const messages = [{ role: 'system', content: SPECTRA_SYSTEM_PROMPT }];
    for (const turn of history.slice(-6)) {
      if (!turn?.text) continue;
      messages.push({
        role: turn.role === 'assistant' ? 'assistant' : 'user',
        content: String(turn.text),
      });
    }

    const userContent = [{ type: 'text', text: `${question}${searchContext}` }];
    if (imageBase64) {
      userContent.push({
        type: 'image_url',
        image_url: { url: `data:${mimeType};base64,${imageBase64}` },
      });
    }
    messages.push({ role: 'user', content: userContent });

    const response = await fetch(`${this._baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this._apiKey}`,
      },
      body: JSON.stringify({
        model: this._model,
        stream: true,
        temperature: 0.35,
        max_tokens: 700,
        messages,
      }),
      signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`Provider API returned HTTP ${response.status}: ${errText.slice(0, 220)}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let idx;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (!raw || raw === '[DONE]') continue;
        try {
          const parsed = JSON.parse(raw);
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            fullText += delta;
            emit({ type: 'delta', text: delta });
          }
        } catch {
          // Ignore incomplete SSE fragment
        }
      }
    }

    emit({
      type: 'done',
      provider: this.id,
      model: this._model,
      text: fullText.trim(),
      sources: sources.map(({ title, url, domain }) => ({ title, url, domain })),
      searchQueries: [],
      uncertain: /\b(uncertain|unsure|hard to tell|cannot confirm|ambiguous|blurry|unclear|might be|could be)\b/i.test(fullText),
    });
  }
}
