/**
 * Real, lightweight, zero-dependency optical boundary & focus analyzer.
 *
 * Operates strictly on actual live camera frame pixel data (downsampled to ~160x120)
 * ONLY when an explicit visual scan is triggered (zero background CPU draw).
 *
 * Never fabricates object labels or fake bounding boxes:
 * - Detects genuine Sobel edge-contrast boundaries around the center target region.
 * - If no distinct high-contrast subject boundary is present, honestly returns `found: false`
 *   and falls back to the calibrated center optical target zone.
 */

export const DEFAULT_CENTER_BOUNDS = Object.freeze({
  x: 0.28,
  y: 0.28,
  width: 0.44,
  height: 0.44,
});

/**
 * Pure pixel analyzer (unit-testable in Node without DOM/Canvas).
 * @param {Uint8ClampedArray} rgba
 * @param {number} width
 * @param {number} height
 */
export function analyzeCenterTarget(rgba, width, height) {
  if (!rgba || width < 16 || height < 16 || rgba.length < width * height * 4) {
    return {
      found: false,
      bounds: { ...DEFAULT_CENTER_BOUNDS },
      focusState: 'unknown',
      isLowLight: false,
      sharpness: 0,
      edgeDensity: 0,
    };
  }

  const total = width * height;
  const gray = new Float32Array(total);
  let lumaSum = 0;

  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const y = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
    gray[i] = y;
    lumaSum += y;
  }

  const avgLuma = lumaSum / total;
  const isLowLight = avgLuma < 42;

  // Compute Sobel gradient magnitude + Laplacian sharpness strictly inside interior pixels
  const grad = new Float32Array(total);
  let gradSum = 0;
  let lapSum = 0;
  let lapSqSum = 0;
  let centerPixels = 0;

  const roiX0 = Math.floor(width * 0.14);
  const roiX1 = Math.floor(width * 0.86);
  const roiY0 = Math.floor(height * 0.14);
  const roiY1 = Math.floor(height * 0.86);

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const gx =
        -gray[idx - width - 1] + gray[idx - width + 1] +
        -2 * gray[idx - 1] + 2 * gray[idx + 1] +
        -gray[idx + width - 1] + gray[idx + width + 1];
      const gy =
        -gray[idx - width - 1] - 2 * gray[idx - width] - gray[idx - width + 1] +
        gray[idx + width - 1] + 2 * gray[idx + width] + gray[idx + width + 1];

      const mag = Math.hypot(gx, gy);
      grad[idx] = mag;
      gradSum += mag;

      if (x >= roiX0 && x <= roiX1 && y >= roiY0 && y <= roiY1) {
        const lap =
          gray[idx - width] + gray[idx + width] + gray[idx - 1] + gray[idx + 1] - 4 * gray[idx];
        lapSum += lap;
        lapSqSum += lap * lap;
        centerPixels++;
      }
    }
  }

  const meanGrad = gradSum / Math.max(1, (width - 2) * (height - 2));
  const lapMean = lapSum / Math.max(1, centerPixels);
  const lapVariance = lapSqSum / Math.max(1, centerPixels) - lapMean * lapMean;
  const sharpness = Math.max(0, Math.round(lapVariance));
  const focusState = sharpness >= 120 ? 'sharp' : 'soft';

  // Adaptive edge threshold weighted toward the center optical zone
  const threshold = Math.max(58, meanGrad * 1.9);
  const cx = width / 2;
  const cy = height / 2;

  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let strongEdges = 0;

  // Accumulate strong edges inside the center-focused search region (avoiding outer frame noise)
  for (let y = roiY0; y < roiY1; y++) {
    const row = y * width;
    const dyNorm = (y - cy) / (height * 0.5);
    for (let x = roiX0; x < roiX1; x++) {
      const dxNorm = (x - cx) / (width * 0.5);
      // Radial preference keeps focus on the centered subject rather than peripheral furniture
      const radialDist = Math.hypot(dxNorm, dyNorm);
      if (radialDist > 0.78) continue;

      if (grad[row + x] >= threshold) {
        strongEdges++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const roiArea = Math.max(1, (roiX1 - roiX0) * (roiY1 - roiY0));
  const edgeDensity = strongEdges / roiArea;

  if (strongEdges < 24 || maxX <= minX || maxY <= minY) {
    return {
      found: false,
      bounds: { ...DEFAULT_CENTER_BOUNDS },
      focusState,
      isLowLight,
      sharpness,
      edgeDensity: Number(edgeDensity.toFixed(4)),
    };
  }

  // Pad detected subject silhouette slightly for clean optical bracket framing
  const padX = Math.round(width * 0.035);
  const padY = Math.round(height * 0.035);
  const bx0 = Math.max(0.08, (minX - padX) / width);
  const by0 = Math.max(0.08, (minY - padY) / height);
  const bx1 = Math.min(0.92, (maxX + padX) / width);
  const by1 = Math.min(0.92, (maxY + padY) / height);
  const bw = bx1 - bx0;
  const bh = by1 - by0;

  // Reject degenerate tiny speckles or full-frame uniform clutter
  const validSubject = bw >= 0.14 && bh >= 0.14 && bw <= 0.82 && bh <= 0.82;

  return {
    found: validSubject,
    bounds: validSubject
      ? {
          x: Number(bx0.toFixed(3)),
          y: Number(by0.toFixed(3)),
          width: Number(bw.toFixed(3)),
          height: Number(bh.toFixed(3)),
        }
      : { ...DEFAULT_CENTER_BOUNDS },
    focusState,
    isLowLight,
    sharpness,
    edgeDensity: Number(edgeDensity.toFixed(4)),
  };
}

/**
 * Captures a small downsampled frame from the active CameraInterface and runs real boundary analysis.
 */
export function scanCameraTarget(cameraDriver) {
  const sampleCanvas = cameraDriver?.captureFrame?.(160);
  if (!sampleCanvas) {
    return {
      hasFrame: false,
      found: false,
      bounds: { ...DEFAULT_CENTER_BOUNDS },
      focusState: 'unavailable',
      isLowLight: false,
      sharpness: 0,
      edgeDensity: 0,
    };
  }

  const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  const imgData = ctx.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height);
  const analysis = analyzeCenterTarget(imgData.data, sampleCanvas.width, sampleCanvas.height);
  return {
    hasFrame: true,
    ...analysis,
  };
}
