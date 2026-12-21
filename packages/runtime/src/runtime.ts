import type { AppConfig, Logger } from '@aivg/core';
import type { Pipeline } from '@aivg/orchestrator';
import type { PersistenceBundle } from '@aivg/persistence';
import type { PromptRegistry } from '@aivg/prompts';
import type { CapabilityRegistry } from '@aivg/providers';
import type { JobBus } from '@aivg/queue';
import type { BudgetGuard, CircuitBreakerRegistry, Router } from '@aivg/routing';

export interface Runtime {
  config: AppConfig;
  logger: Logger;
  persistence: PersistenceBundle;
  prompts: PromptRegistry;
  registry: CapabilityRegistry;
  router: Router;
  budget: BudgetGuard;
  breaker: CircuitBreakerRegistry;
  jobBus: JobBus;
  pipeline: Pipeline;
}
