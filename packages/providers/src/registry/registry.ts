import { NotFoundError } from '@aivg/core';
import type { Capability } from '@aivg/domain';
import type { Adapter } from '../common.js';
import type { CapabilityRoute, QualityTier, RoutingPolicy } from './routing-policy.js';

/**
 * In-process registry of capability adapters. Adapters are registered by
 * (capability, vendor name). Selection follows the configured RoutingPolicy:
 * tier override → default → fallback chain.
 *
 * This is the single integration point business code (workers, services) uses
 * to obtain a vendor; nothing else may import a vendor-specific module.
 */
export class CapabilityRegistry {
  private readonly adapters = new Map<string, Adapter>();
  private routing: RoutingPolicy = {};

  private static key(capability: Capability, vendor: string): string {
    return `${capability}:${vendor}`;
  }

  register(adapter: Adapter): void {
    const key = CapabilityRegistry.key(adapter.capability, adapter.vendor);
    if (this.adapters.has(key)) {
      throw new Error(`Adapter already registered for ${key}`);
    }
    this.adapters.set(key, adapter);
  }

  setRouting(policy: RoutingPolicy): void {
    this.routing = policy;
  }

  list(capability: Capability): Adapter[] {
    const out: Adapter[] = [];
    for (const [key, adapter] of this.adapters) {
      if (key.startsWith(`${capability}:`)) out.push(adapter);
    }
    return out;
  }

  get<A extends Adapter>(capability: Capability, vendor: string): A {
    const adapter = this.adapters.get(CapabilityRegistry.key(capability, vendor));
    if (!adapter) {
      throw new NotFoundError(`No adapter registered for ${capability}:${vendor}`);
    }
    return adapter as A;
  }

  /**
   * Select an adapter for a capability following the routing policy.
   * Caller may also pass a tier hint or an explicit vendor override.
   */
  select<A extends Adapter>(
    capability: Capability,
    options: { tier?: QualityTier; vendor?: string } = {},
  ): A {
    if (options.vendor) return this.get<A>(capability, options.vendor);

    const route: CapabilityRoute | undefined = this.routing[capability];
    if (!route) {
      throw new NotFoundError(`No routing configured for capability ${capability}`);
    }

    const tierVendor = options.tier ? route.tiers?.[options.tier] : undefined;
    const vendor = tierVendor ?? route.default;
    return this.get<A>(capability, vendor);
  }

  fallbackChain(capability: Capability): string[] {
    const route = this.routing[capability];
    if (!route) return [];
    return [route.default, ...(route.fallback ?? [])];
  }
}
