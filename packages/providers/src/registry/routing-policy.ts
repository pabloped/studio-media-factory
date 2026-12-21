import type { Capability } from '@aivg/domain';

export type QualityTier = 'draft' | 'standard' | 'premium';

export interface CapabilityRoute {
  default: string;
  fallback?: string[];
  tiers?: Partial<Record<QualityTier, string>>;
}

export type RoutingPolicy = Partial<Record<Capability, CapabilityRoute>>;

export interface BudgetPolicy {
  perAssetUSD: number;
  perPersonaDailyUSD: number;
  tenantMonthlyUSD: number;
}
