# SPECTRA — Modular AR Operating Interface (v0.1)

A lightweight, zero-dependency, installable Progressive Web App optimised for iPhone Safari that simulates wearable AR glasses using your phone's rear camera, IMU motion sensors, microphone, and display.

## Architecture

SPECTRA separates hardware drivers from UI and AR modules so physical wearable glasses can drop in later without rewriting the OS:

- **`src/hal/interfaces.js`** — Hardware-independent contracts (`CameraInterface`, `DisplayInterface`, `SensorInterface`, `AudioInterface`, `AIInterface`).
- **`src/hal/web-*.js`** — iPhone Safari drivers (`WebCameraDriver`, `WebDisplayDriver`, `WebSensorDriver`, `WebAudioDriver`, `AIRegistry`).
- **`src/modules/`** — Pluggable optical modules (`OpticalHorizonModule`, `OpticalReticleModule`) plus honest extension slots (`ai-vision`, `voice-commands`, `spatial-tracking`, `navigation`, `memory-context`, `custom-apps`). No fake AI is included.
- **`src/core/`** — `EventBus`, persistent `StorageService` (`localStorage`), and battery-aware `SpectraRuntime` (auto-pauses camera and IMU when backgrounded).

## Simplest Ways to Access from Your iPhone (HTTPS Required)

iPhone Safari requires **HTTPS** for rear camera, microphone, motion sensors, and Home Screen PWA installation.

### Option 1: Local Wi-Fi HTTPS (Zero Accounts, Instant)

On a computer connected to the same Wi-Fi as your iPhone:

```bash
node scripts/serve.mjs
```

1. The script automatically generates a local TLS certificate in `certs/` using `openssl` and prints your local iPhone URL (for example `https://192.168.1.42:8443`).
2. Open that URL in **iPhone Safari**.
3. On the self-signed certificate warning, tap **Show Details → visit this website**.
4. Tap **Share → Add to Home Screen** to install SPECTRA as a full-screen standalone app.
5. Allow **Camera** access when prompted, and tap **IMU** in the bottom dock to enable orientation/compass sensors.

### Option 2: Free Trusted HTTPS Hosting (Zero Certificate Warnings)

Because SPECTRA is 100% static HTML/CSS/JS with zero build step, you can push this folder to a GitHub repository and enable **GitHub Pages** (Settings → Pages → Deploy from branch). GitHub Pages gives you an automatic trusted `https://<user>.github.io/<repo>/` URL that opens cleanly on iPhone Safari with no certificate prompt and supports instant Home Screen installation.

## Development & Tests

```bash
# Run unit tests (zero dependencies, built-in Node test runner)
node --test tests/spectra.test.mjs

# Regenerate PWA PNG icons (180, 192, 512)
node scripts/generate-icons.mjs

# Run local HTTPS server (default port 8443)
node scripts/serve.mjs
```
