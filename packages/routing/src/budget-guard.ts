import type {
  BudgetGuardDecision,
  CostLedger,
  PersonaId,
  TenantId,
} from '@aivg/domain';

export interface BudgetCaps {
  perAssetUSD: number;
  perPersonaDailyUSD: number;
  tenantMonthlyUSD: number;
}

/**
 * Pre-call budget gate. Consults the cost ledger to compute current spend in
 * the relevant windows and rejects when caps would be exceeded by the
 * estimated call cost.
 */
export class BudgetGuard {
  constructor(
    private readonly ledger: CostLedger,
    private readonly caps: BudgetCaps,
  ) {}

  async check(input: {
    tenantId: TenantId;
    personaId?: PersonaId;
    assetId?: string;
    estimatedCostUSD: number;
  }): Promise<BudgetGuardDecision> {
    if (input.assetId) {
      const spent = await this.ledger.sumByAsset(input.assetId);
      if (spent + input.estimatedCostUSD > this.caps.perAssetUSD) {
        return this.denied('asset', spent, this.caps.perAssetUSD, input);
      }
    }
    if (input.personaId) {
      const { from, to } = dayWindow();
      const spent = await this.ledger.sumByPersona(input.personaId, from, to);
      if (spent + input.estimatedCostUSD > this.caps.perPersonaDailyUSD) {
        return this.denied('persona-daily', spent, this.caps.perPersonaDailyUSD, input);
      }
    }
    {
      const { from, to } = monthWindow();
      const spent = await this.ledger.sumByTenant(input.tenantId, from, to);
      if (spent + input.estimatedCostUSD > this.caps.tenantMonthlyUSD) {
        return this.denied('tenant-monthly', spent, this.caps.tenantMonthlyUSD, input);
      }
    }
    return { allowed: true };
  }

  private denied(
    scope: 'asset' | 'persona-daily' | 'tenant-monthly',
    spent: number,
    cap: number,
    input: { tenantId: TenantId; personaId?: PersonaId },
  ): BudgetGuardDecision {
    const window =
      scope === 'asset'
        ? { from: 'asset-start', to: 'now' }
        : scope === 'persona-daily'
        ? dayWindow()
        : monthWindow();
    return {
      allowed: false,
      reason: `${scope} cap would be exceeded (spent ${spent.toFixed(4)} of ${cap})`,
      scope,
      utilization: {
        tenantId: input.tenantId,
        ...(input.personaId !== undefined && { personaId: input.personaId }),
        scope,
        capUSD: cap,
        spentUSD: spent,
        windowFromIso: window.from,
        windowToIso: window.to,
        createdAt: new Date().toISOString(),
      },
    };
  }
}

function dayWindow(): { from: string; to: string } {
  const now = new Date();
  const from = new Date(now);
  from.setUTCHours(0, 0, 0, 0);
  const to = new Date(now);
  to.setUTCHours(23, 59, 59, 999);
  return { from: from.toISOString(), to: to.toISOString() };
}

function monthWindow(): { from: string; to: string } {
  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0, 23, 59, 59, 999));
  return { from: from.toISOString(), to: to.toISOString() };
}
