import { detectQueryIntent } from './providers/base-provider.mjs';
import { GeminiProvider } from './providers/gemini-provider.mjs';
import { OpenAICompatibleProvider } from './providers/openai-provider.mjs';

const MAX_BODY_BYTES = 4 * 1024 * 1024; // 4 MB cap for compressed camera frame + question

/**
 * Resolves the active backend AI provider from environment variables.
 * Keeps all API keys strictly server-side.
 */
export function createProviderRegistry(env = process.env) {
  const providers = {
    gemini: new GeminiProvider(env),
    openai: new OpenAICompatibleProvider(env),
  };

  const preferred = (env.SPECTRA_AI_PROVIDER || '').toLowerCase();
  let active = null;
  if (preferred && providers[preferred]?.isConfigured()) {
    active = providers[preferred];
  } else if (providers.gemini.isConfigured()) {
    active = providers.gemini;
  } else if (providers.openai.isConfigured()) {
    active = providers.openai;
  }

  return { providers, active };
}

function setCorsHeaders(req, res, allowedOrigin = '*') {
  const origin = req.headers.origin;
  if (allowedOrigin === '*') {
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
  } else {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Vary', 'Origin');
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error('Request payload exceeds 4 MB limit.');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

/**
 * Shared zero-dependency HTTP/HTTPS API route handler for SPECTRA Visual Intelligence.
 * Returns true if the request matched an `/api/*` endpoint, false otherwise.
 */
export async function handleSpectraApi(req, res, env = process.env) {
  const urlPath = (req.url || '/').split('?')[0];
  if (!urlPath.startsWith('/api/')) return false;

  setCorsHeaders(req, res, env.SPECTRA_CORS_ORIGIN || '*');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return true;
  }

  const registry = createProviderRegistry(env);

  if (req.method === 'GET' && urlPath === '/api/health') {
    const payload = {
      ok: true,
      service: 'spectra-visual-intelligence',
      configured: Boolean(registry.active),
      activeProvider: registry.active
        ? { id: registry.active.id, name: registry.active.name }
        : null,
      availableProviders: Object.values(registry.providers).map((p) => ({
        id: p.id,
        name: p.name,
        configured: p.isConfigured(),
      })),
    };
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
    return true;
  }

  if (req.method === 'POST' && urlPath === '/api/vision/query') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message || 'Invalid JSON body.' }));
      return true;
    }

    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'A question is required.' }));
      return true;
    }

    const requestedProvider = typeof body.provider === 'string' ? body.provider.toLowerCase() : '';
    const provider =
      (requestedProvider && registry.providers[requestedProvider]?.isConfigured()
        ? registry.providers[requestedProvider]
        : registry.active) || null;

    if (!provider) {
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          error: 'No AI provider API key is configured on the SPECTRA backend.',
          hint: 'Set GEMINI_API_KEY (recommended for live search grounding) or OPENAI_API_KEY on the server.',
        })
      );
      return true;
    }

    // Stream genuine processing stages & answer chunks over SSE
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    const emit = (event) => {
      if (res.writableEnded) return;
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    try {
      const intent = detectQueryIntent(question);
      await provider.analyzeVisualQuery({
        imageBase64: typeof body.imageBase64 === 'string' ? body.imageBase64 : null,
        mimeType: typeof body.mimeType === 'string' ? body.mimeType : 'image/jpeg',
        question,
        history: Array.isArray(body.history) ? body.history : [],
        intent,
        emit,
        signal: controller.signal,
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        emit({
          type: 'error',
          message: err?.message || 'Visual intelligence request failed.',
        });
      }
    } finally {
      if (!res.writableEnded) res.end();
    }
    return true;
  }

  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: 'Unknown API endpoint.' }));
  return true;
}
