#!/usr/bin/env node
/**
 * Zero-dependency HTTPS & static server for SPECTRA PWA.
 *
 * Automatically generates a local self-signed TLS certificate with SANs for
 * localhost and your Wi-Fi LAN IP (using openssl) so iPhone Safari permits
 * rear camera, microphone, motion sensors, and Home Screen PWA installation.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleSpectraApi, createProviderRegistry } from '../server/api-handler.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const CERTS_DIR = join(ROOT, 'certs');
const SERVER_DIR = join(ROOT, 'server');
const KEY_PATH = join(CERTS_DIR, 'spectra-key.pem');
const CERT_PATH = join(CERTS_DIR, 'spectra-cert.pem');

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

function getLanAddresses() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(nets)) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

function ensureCertificate(lanIps) {
  if (existsSync(KEY_PATH) && existsSync(CERT_PATH)) {
    return;
  }
  mkdirSync(CERTS_DIR, { recursive: true });
  const sanEntries = ['DNS:localhost', 'IP:127.0.0.1', ...lanIps.map((ip) => `IP:${ip}`)];
  const san = sanEntries.join(',');

  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-sha256',
      '-days',
      '365',
      '-nodes',
      '-keyout',
      KEY_PATH,
      '-out',
      CERT_PATH,
      '-subj',
      '/CN=SPECTRA Local Dev',
      '-addext',
      `subjectAltName=${san}`,
    ],
    { stdio: 'pipe' }
  );
  console.log(`[SPECTRA] Generated local TLS certificate in certs/ (${san})`);
}

async function handleRequest(req, res) {
  if (await handleSpectraApi(req, res, process.env)) {
    return;
  }

  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const safePath = urlPath === '/' ? '/index.html' : urlPath;
  const filePath = resolve(ROOT, `.${safePath}`);

  // Prevent directory traversal outside project root or exposing private TLS keys / backend code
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
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(readFileSync(filePath));
}

const args = process.argv.slice(2);
const useHttp = args.includes('--http');
const portIdx = args.indexOf('--port');
const port = portIdx !== -1 ? Number(args[portIdx + 1]) : (useHttp ? 8080 : 8443);
const host = useHttp ? '127.0.0.1' : '0.0.0.0';

const lanIps = getLanAddresses();

if (useHttp) {
  const server = http.createServer(handleRequest);
  server.listen(port, host, () => {
    console.log(`[SPECTRA] HTTP preview running at http://${host}:${port}`);
  });
} else {
  ensureCertificate(lanIps);
  const server = https.createServer(
    {
      key: readFileSync(KEY_PATH),
      cert: readFileSync(CERT_PATH),
    },
    handleRequest
  );
  server.listen(port, host, () => {
    console.log('\nSPECTRA AR Interface — Local HTTPS Server');
    console.log(`  Local:  https://localhost:${port}`);
    for (const ip of lanIps) {
      console.log(`  iPhone: https://${ip}:${port}`);
    }
    console.log('\nOn iPhone Safari: open the iPhone URL, tap "Show Details" -> "visit this website".\n');
  });
}
