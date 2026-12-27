/**
 * Architectural extension slot descriptors for upcoming SPECTRA OS capabilities.
 *
 * These are strictly honest interface contracts showing which HAL bindings are
 * already wired and ready. Zero fake AI, mock detections, or simulated responses.
 */
export const FUTURE_MODULE_SLOTS = Object.freeze([
  {
    id: 'spatial-tracking',
    name: 'Spatial Anchors & Tracking',
    requires: ['CameraInterface', 'SensorInterface', 'AIInterface("spatial")'],
    summary: 'World-locked spatial pins and 6DoF pose fusion when optical SLAM or glasses hardware is connected.',
  },
  {
    id: 'navigation',
    name: 'Heads-Up Navigation',
    requires: ['SensorInterface (Compass)', 'DisplayInterface'],
    summary: 'Turn-by-turn directional chevrons projected along the top compass rail.',
  },
  {
    id: 'memory-context',
    name: 'Contextual Memory',
    requires: ['StorageService', 'AIInterface("memory")'],
    summary: 'Local-first encrypted note & spatial recall layer.',
  },
  {
    id: 'custom-apps',
    name: 'Custom Micro-Apps SDK',
    requires: ['ModuleManager.register()', 'DisplayInterface'],
    summary: 'Drop-in ES module plugins rendered directly inside the active monocular or full-screen surface.',
  },
]);
