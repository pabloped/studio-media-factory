import { ConfigError, createLogger, loadConfig } from '@aivg/core';
import { bootstrapRuntime, DatabaseUnavailableError, type Runtime } from '@aivg/runtime';
import { registerAllWorkers } from './workers/index.js';

async function bootstrap(): Promise<void> {
  let config: ReturnType<typeof loadConfig>;
  try {
    config = loadConfig();
  } catch (error: unknown) {
    if (error instanceof ConfigError) {
      // eslint-disable-next-line no-console
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }

  const logger = createLogger({ service: 'worker', level: config.LOG_LEVEL });
  let runtime: Runtime;
  try {
    runtime = await bootstrapRuntime({ config, logger });
  } catch (error: unknown) {
    if (error instanceof DatabaseUnavailableError) {
      // eslint-disable-next-line no-console
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
  registerAllWorkers(runtime);
  await runtime.jobBus.start();
  logger.info({ backend: config.QUEUE_BACKEND }, 'worker ready');

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'shutting down worker');
    await runtime.jobBus.stop();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

void bootstrap();
