#!/usr/bin/env node
/**
 * All-in-one zero-dependency SPECTRA Server (PWA + Secure Visual Intelligence API).
 *
 * Deploy to Cloud Run, Render, Railway, or Fly.io with GEMINI_API_KEY set as a
 * server environment variable. The host provides automatic HTTPS and a single URL
 * that opens SPECTRA on iPhone Safari with live Visual Intelligence ready immediately.
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleSpectraApi, createProviderRegistry } from './api-handler.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const CERTS_DIR = join(ROOT, 'certs');
const SERVER_DIR = join(ROOT, 'server');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';

const server = http.createServer(async (req, res) => {
  if (await handleSpectraApi(req, res, process.env)) return;

  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const safePath = urlPath === '/' ? '/index.html' : urlPath;
  const filePath = resolve(ROOT, `.${safePath}`);

  if (
    !filePath.startsWith(ROOT) ||
    filePath.startsWith(CERTS_DIR) ||
    filePath.startsWith(SERVER_DIR) ||
    !existsSync(filePath)
  ) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const stat = statSync(filePath);
  if (stat.isDirectory()) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  const ext = extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(readFileSync(filePath));
});

server.listen(PORT, HOST, () => {
  const { active } = createProviderRegistry(process.env);
  console.log(`[SPECTRA] Full app + API listening on http://${HOST}:${PORT}`);
  console.log(
    active
      ? `[SPECTRA] Active AI provider: ${active.name}`
      : '[SPECTRA] WARNING: No API key configured (set GEMINI_API_KEY or OPENAI_API_KEY).'
  );
});
