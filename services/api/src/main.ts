import { ConfigError, createLogger, loadConfig } from '@aivg/core';
import { DatabaseUnavailableError } from '@aivg/runtime';
import { registerAllWorkers } from '@aivg/worker';
import { buildApp } from './app.js';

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

  const logger = createLogger({ service: 'api', level: config.LOG_LEVEL });
  let built: Awaited<ReturnType<typeof buildApp>>;
  try {
    built = await buildApp({ config, logger });
  } catch (error: unknown) {
    if (error instanceof DatabaseUnavailableError) {
      // eslint-disable-next-line no-console
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
  const { app, runtime } = built;
  const port = config.PORT ?? 3000;
  const host = config.HOST;

  // Combined mode: register and start workers in this process. Useful for
  // single-machine local dev (the vertical slice runs end-to-end without a
  // separate worker process). Production deployments should run the dedicated
  // worker service instead.
  const runWorkers =
    config.SERVICE_NAME === 'all' || process.env.AIVG_RUN_WORKERS === 'true';
  if (runWorkers) {
    registerAllWorkers(runtime);
    await runtime.jobBus.start();
    logger.info({ mode: 'combined' }, 'workers running in api process');
  }

  try {
    await app.listen({ port, host });
    logger.info({ host, port, runWorkers }, 'api listening');
  } catch (error: unknown) {
    logger.fatal({ err: error }, 'failed to start api');
    process.exit(1);
  }

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'shutting down api');
    await runtime.jobBus.stop();
    await app.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

void bootstrap();
