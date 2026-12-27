import { AIInterface } from './interfaces.js';

/**
 * Hardware- and backend-independent AI Provider Registry.
 *
 * Intentionally ships with zero fake AI functionality.
 * Future local (WebGPU / on-device NPU) or companion AI providers register
 * against standard capability slots ('vision', 'voice', 'reasoning', 'memory').
 */
export class AIRegistry extends AIInterface {
  constructor({ bus }) {
    super('ai-registry', 'Modular AI Bus (Unbound)');
    this._bus = bus;
    /** @type {Map<string, object>} */
    this._providers = new Map();
    this._capabilities = ['vision', 'voice', 'spatial', 'memory'];
  }

  registerProvider(capability, provider) {
    if (!capability || !provider) {
      throw new Error('Capability name and provider object are required.');
    }
    this._providers.set(capability, provider);
    this._bus?.emit('ai:provider-changed', { capability, provider });
  }

  unregisterProvider(capability) {
    this._providers.delete(capability);
    this._bus?.emit('ai:provider-changed', { capability, provider: null });
  }

  getProvider(capability) {
    return this._providers.get(capability) || null;
  }

  listCapabilities() {
    return this._capabilities.map((cap) => {
      const provider = this._providers.get(cap) || null;
      return {
        capability: cap,
        connected: Boolean(provider),
        providerName: provider?.name || null,
      };
    });
  }

  getTelemetry() {
    const boundCount = this._providers.size;
    return {
      id: this.id,
      driver: boundCount > 0 ? `AI Bus (${boundCount} bound)` : this.label,
      status: boundCount > 0 ? 'active' : 'standby',
      boundCount,
    };
  }
}
