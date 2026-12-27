#!/usr/bin/env node
/**
 * Standalone zero-dependency SPECTRA Visual Intelligence API Server.
 * Suitable for Cloud Run, Render, Fly.io, or local hosting alongside GitHub Pages.
 *
 * Usage:
 *   GEMINI_API_KEY=... node server/api-server.mjs
 *   (or OPENAI_API_KEY=... TAVILY_API_KEY=... node server/api-server.mjs)
 */

import http from 'node:http';
import { handleSpectraApi, createProviderRegistry } from './api-handler.mjs';

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';

const server = http.createServer(async (req, res) => {
  const handled = await handleSpectraApi(req, res, process.env);
  if (handled) return;

  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(
    JSON.stringify({
      service: 'SPECTRA Visual Intelligence Backend',
      endpoints: ['GET /api/health', 'POST /api/vision/query'],
    })
  );
});

server.listen(PORT, HOST, () => {
  const { active } = createProviderRegistry(process.env);
  console.log(`[SPECTRA API] Listening on http://${HOST}:${PORT}`);
  console.log(
    active
      ? `[SPECTRA API] Active provider: ${active.name}`
      : '[SPECTRA API] WARNING: No API key configured (set GEMINI_API_KEY or OPENAI_API_KEY).'
  );
});
