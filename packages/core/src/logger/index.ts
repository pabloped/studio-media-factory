import { AsyncLocalStorage } from 'node:async_hooks';
import { pino, type Logger as PinoLogger } from 'pino';

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';

export interface LogContext {
  correlationId?: string;
  tenantId?: string;
  personaId?: string;
  pipelineRunId?: string;
  jobId?: string;
}

const contextStorage = new AsyncLocalStorage<LogContext>();

export interface CreateLoggerOptions {
  service: string;
  level?: LogLevel;
  /**
   * Where the lines go. Standard output by default. A program that speaks a
   * protocol on its standard output logs to standard error.
   */
  destination?: 'stdout' | 'stderr';
}

export type Logger = PinoLogger;

export function createLogger(options: CreateLoggerOptions): Logger {
  const settings = {
    level: options.level ?? 'info',
    base: { service: options.service },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label: string) => ({ level: label }),
    },
    mixin: () => contextStorage.getStore() ?? {},
  };
  // Written at once, so a line is not lost when the process ends.
  return options.destination === 'stderr'
    ? pino(settings, pino.destination({ dest: 2, sync: true }))
    : pino(settings);
}

export function withLogContext<T>(context: LogContext, fn: () => T): T {
  const merged = { ...(contextStorage.getStore() ?? {}), ...context };
  return contextStorage.run(merged, fn);
}

export function getLogContext(): LogContext {
  return contextStorage.getStore() ?? {};
}

export { LOG_TEXT_LIMIT, shorten } from './shorten.js';
