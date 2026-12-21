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
}

export type Logger = PinoLogger;

export function createLogger(options: CreateLoggerOptions): Logger {
  return pino({
    level: options.level ?? 'info',
    base: { service: options.service },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label: string) => ({ level: label }),
    },
    mixin: () => contextStorage.getStore() ?? {},
  });
}

export function withLogContext<T>(context: LogContext, fn: () => T): T {
  const merged = { ...(contextStorage.getStore() ?? {}), ...context };
  return contextStorage.run(merged, fn);
}

export function getLogContext(): LogContext {
  return contextStorage.getStore() ?? {};
}
