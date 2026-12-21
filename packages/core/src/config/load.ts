import { envSchema, type AppConfig } from './schema.js';

export class ConfigError extends Error {
  constructor(
    message: string,
    public readonly issues: ReadonlyArray<{ path: string; message: string }>,
  ) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (parsed.success) return parsed.data;

  const issues = parsed.error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
  const summary = issues.map((i) => `  - ${i.path}: ${i.message}`).join('\n');
  throw new ConfigError(
    `Invalid environment configuration:\n${summary}\nSee .env.example for the schema.`,
    issues,
  );
}
