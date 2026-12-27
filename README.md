# SPECTRA — Modular AR Operating Interface (v0.2)

A lightweight, zero-dependency, installable Progressive Web App optimised for iPhone Safari that simulates wearable AR glasses using your phone's rear camera, IMU motion sensors, microphone, and display — now with **push-to-talk Visual Intelligence**.

## Architecture

SPECTRA separates hardware drivers, UI, and backend AI providers so physical wearable glasses or alternative AI backends drop in without rewriting the OS:

- **`src/hal/`** — Hardware-independent drivers (`WebCameraDriver`, `WebDisplayDriver`, `WebSensorDriver`, `WebAudioDriver`, `WebVoiceController`, `AIRegistry`, `RemoteVisualAIProvider`).
- **`src/vision/target-analyzer.js`** — Real zero-dependency Sobel edge-contrast & Laplacian sharpness analyzer around the center camera target (never fabricates object bounds).
- **`src/modules/`** — Pluggable optical modules (`OpticalHorizonModule`, `OpticalReticleModule`, `VisualIntelligenceModule`).
- **`server/`** — Zero-dependency Node.js Visual Intelligence backend (`GeminiProvider` with live Google Search grounding + `OpenAICompatibleProvider`) keeping API keys strictly server-side and streaming SSE stages & answers.

## Privacy Guarantees

- Microphone and speech recognition remain **completely inactive** until you explicitly tap the mic button.
- Press once to listen, press again to stop, or pause speaking to auto-stop.
- Every audio track and recognition session is terminated immediately on stop, cancel, error, or app backgrounding.
- Camera frames are captured and sent **only** when you submit a question.

## Running with Live Visual Intelligence (Secure Backend)

### Option 1: All-in-One Local HTTPS Server (iPhone on Same Wi-Fi)

```bash
GEMINI_API_KEY="your-key" node scripts/serve.mjs
```
*(Or use `OPENAI_API_KEY="your-key"` and optional `TAVILY_API_KEY="your-key"` for live shopping search.)*

Open the printed `https://<your-lan-ip>:8443` URL in iPhone Safari, accept the self-signed certificate (**Show Details → visit this website**), and tap **Share → Add to Home Screen**.

### Option 2: GitHub Pages PWA + Hosted Backend API

1. Deploy `server/api-server.mjs` to any Node 22 host (Google Cloud Run, Render, Fly.io, Railway) with `GEMINI_API_KEY` set as a server secret.
2. Open the installed GitHub Pages PWA (`https://<user>.github.io/spectra/`) on your iPhone.
3. Open **System → Visual Intelligence Backend**, enter your HTTPS backend URL, and tap **Test**.

## Tests

```bash
node --test tests/spectra.test.mjs
```
