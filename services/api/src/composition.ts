import type { AppConfig, Logger } from '@aivg/core';
import { bootstrapRuntime, type Runtime } from '@aivg/runtime';

export type AppDependencies = Runtime;

export async function composeDependencies(
  config: AppConfig,
  logger: Logger,
): Promise<AppDependencies> {
  return bootstrapRuntime({ config, logger });
}
