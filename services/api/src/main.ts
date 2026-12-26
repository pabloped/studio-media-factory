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

  // Combined mode: the workers run in this process. It is the only mode that
  // works today. The API does not call the workers: it leaves a job in the
  // queue and a worker takes it, and the queue lives in the memory of one
  // process. A separate worker process has a queue of its own and never sees
  // the jobs of the API. Running them apart needs a queue both can reach.
  const runWorkers =
    config.SERVICE_NAME === 'all' || process.env.AIVG_RUN_WORKERS === 'true';
  if (runWorkers) {
    registerAllWorkers(runtime);
    await runtime.jobBus.start();
    logger.info({ mode: 'combined' }, 'workers running in api process');
  } else {
    logger.warn(
      { serviceName: config.SERVICE_NAME },
      'The workers are not running in this process, and the job queue is in memory: an image or a video started through this API will wait and never be made. Start the app with "npm run dev:all", or set SERVICE_NAME=all.',
    );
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
