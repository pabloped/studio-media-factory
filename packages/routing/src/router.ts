import {
  FatalError,
  TransientError,
  isAppError,
  newPrefixedId,
  type Logger,
} from '@aivg/core';
import type {
  AssetId,
  Capability,
  CostLedger,
  CostRecord,
  ModelCall,
  ModelCallRepository,
  PersonaId,
  PipelineRunId,
  PromptRef,
  TenantId,
} from '@aivg/domain';
import type {
  Adapter,
  CallContext,
  CallTelemetry,
  CapabilityRegistry,
  ProviderResult,
  QualityTier,
} from '@aivg/providers';
import type { BudgetGuard } from './budget-guard.js';
import { sanitizeForLog, wrapAdapterForLogging, type ModelCallLogEntry } from './_call-log.js';
import type { CircuitBreakerRegistry } from './circuit-breaker.js';
import { withRetry, type RetryOptions } from './retry.js';

export interface RouterCallOptions {
  capability: Capability;
  context: CallContext & {
    tenantId: TenantId;
    personaId?: PersonaId;
    pipelineRunId?: PipelineRunId;
    assetId?: AssetId;
    /** The prompt template and version the caller rendered for this call. */
    prompt?: PromptRef;
  };
  tier?: QualityTier;
  vendor?: string;
  estimatedCostUSD?: number;
  retry?: RetryOptions;
}

export class Router {
  constructor(
    private readonly registry: CapabilityRegistry,
    private readonly ledger: CostLedger,
    private readonly logger: Logger,
    private readonly breaker: CircuitBreakerRegistry,
    private readonly budget: BudgetGuard,
    /** Where every call is recorded. Without it only the log file gets them. */
    private readonly modelCalls?: ModelCallRepository,
  ) {}

  /**
   * Resolves an adapter according to routing policy + circuit-breaker state +
   * budget guard, executes `invoke`, records cost, and emits telemetry. Retries
   * on classified-retryable errors. Falls through the fallback chain on
   * non-retryable adapter failures.
   */
  async call<A extends Adapter, T>(
    options: RouterCallOptions,
    invoke: (adapter: A) => Promise<ProviderResult<T>>,
  ): Promise<ProviderResult<T>> {
    if (options.estimatedCostUSD && options.estimatedCostUSD > 0) {
      const decision = await this.budget.check({
        tenantId: options.context.tenantId,
        ...(options.context.personaId !== undefined && { personaId: options.context.personaId }),
        ...(options.context.assetId !== undefined && { assetId: options.context.assetId }),
        estimatedCostUSD: options.estimatedCostUSD,
      });
      if (!decision.allowed) {
        throw new FatalError(`Budget guard denied call: ${decision.reason}`, {
          details: { utilization: decision.utilization },
        });
      }
    }

    const candidates = this.candidateVendors(options);
    let lastError: unknown;
    for (const vendor of candidates) {
      if (this.breaker.isOpen(options.capability, vendor)) {
        this.logger.warn(
          { capability: options.capability, vendor },
          'circuit open; skipping vendor',
        );
        continue;
      }
      let adapter: A;
      try {
        adapter = this.registry.get<A>(options.capability, vendor);
      } catch (error: unknown) {
        // Configured vendor not registered in this process — skip and try next.
        this.logger.warn(
          { capability: options.capability, vendor },
          'adapter not registered; skipping',
        );
        lastError = error;
        continue;
      }
      // Wrap the adapter so EVERY method call (synthesize, generateText,
      // generateImage, composite, etc.) is recorded: in the model calls of
      // the database and in tmp/model-calls.jsonl. Transparent to the
      // caller — same shape.
      const loggedAdapter = wrapAdapterForLogging(
        adapter as unknown as object,
        {
          capability: options.capability,
          vendor,
          ...(options.context.pipelineRunId !== undefined && {
            pipelineRunId: options.context.pipelineRunId,
          }),
          tenantId: options.context.tenantId,
          ...(options.context.personaId !== undefined && { personaId: options.context.personaId }),
        },
        (entry) => this.recordModelCall(options, entry),
      ) as A;
      try {
        const result = await withRetry(() => invoke(loggedAdapter), options.retry);
        this.breaker.record(options.capability, vendor, true);
        await this.recordCost(options, result.telemetry);
        this.logger.debug(
          {
            capability: options.capability,
            vendor: result.telemetry.vendor,
            model: result.telemetry.model,
            costUSD: result.telemetry.costUSD,
            latencyMs: result.telemetry.latencyMs,
          },
          'router call succeeded',
        );
        return result;
      } catch (error: unknown) {
        lastError = error;
        this.breaker.record(options.capability, vendor, false);
        const cls = isAppError(error) ? error.errorClass : 'Fatal';
        this.logger.warn(
          { capability: options.capability, vendor, errorClass: cls },
          'router call failed; trying fallback',
        );
        // Stop fallback on Validation / ContentRefused / PolicyRejected.
        if (cls === 'Validation' || cls === 'ContentRefused' || cls === 'PolicyRejected') {
          throw error;
        }
      }
    }
    if (lastError) throw lastError;
    throw new TransientError(`No vendor available for ${options.capability}`);
  }

  /** Best effort: a call that cannot be recorded never fails the work. */
  private recordModelCall(options: RouterCallOptions, entry: ModelCallLogEntry): void {
    if (!this.modelCalls) return;
    const call: ModelCall = {
      id: newPrefixedId('mc'),
      tenantId: options.context.tenantId,
      ...(options.context.personaId !== undefined && { personaId: options.context.personaId }),
      ...(options.context.pipelineRunId !== undefined && {
        pipelineRunId: options.context.pipelineRunId,
      }),
      capability: options.capability,
      vendor: entry.vendor,
      ...(entry.model !== undefined && { model: entry.model }),
      method: entry.method,
      ...(entry.input !== undefined && { input: sanitizeForLog(entry.input) }),
      ...(entry.output !== undefined && { output: sanitizeForLog(entry.output) }),
      ...(entry.telemetry !== undefined && {
        telemetry: sanitizeForLog(entry.telemetry) as Record<string, unknown>,
      }),
      latencyMs: entry.latencyMs ?? 0,
      ...(entry.error !== undefined && { error: entry.error }),
      ...(options.context.prompt !== undefined && { prompt: options.context.prompt }),
      createdAt: new Date().toISOString(),
    };
    this.modelCalls.append(call).catch((error: unknown) => {
      this.logger.warn(
        { err: error instanceof Error ? error.message : String(error) },
        'could not record a model call',
      );
    });
  }

  private candidateVendors(options: RouterCallOptions): string[] {
    if (options.vendor) return [options.vendor];
    return this.registry.fallbackChain(options.capability);
  }

  private async recordCost(
    options: RouterCallOptions,
    telemetry: CallTelemetry,
  ): Promise<void> {
    const entry: CostRecord = {
      id: newPrefixedId('cr'),
      tenantId: options.context.tenantId,
      ...(options.context.personaId !== undefined && { personaId: options.context.personaId }),
      ...(options.context.pipelineRunId !== undefined && {
        pipelineRunId: options.context.pipelineRunId,
      }),
      ...(options.context.assetId !== undefined && { assetId: options.context.assetId }),
      capability: options.capability,
      vendor: telemetry.vendor,
      model: telemetry.model,
      inputUnits: telemetry.inputUnits,
      outputUnits: telemetry.outputUnits,
      unitType: telemetry.unitType,
      costUSD: telemetry.costUSD,
      latencyMs: telemetry.latencyMs,
      createdAt: new Date().toISOString(),
    };
    await this.ledger.record(entry);
  }
}
