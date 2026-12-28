import { createServer } from 'node:net';
import { afterAll, describe, expect, it } from 'vitest';
import { createLogger, loadConfig } from '@aivg/core';
import { closeConnection } from '@aivg/persistence';
import { bootstrapRuntime } from './bootstrap.js';
import { DatabaseUnavailableError, explainDatabaseError } from './database-error.js';

const URL_LOCAL = 'postgres://aivg:hunter2-secret@localhost:5433/aivg';

function withCode(code: string, message = 'boom'): Error {
  return Object.assign(new Error(message), { code });
}

describe('explainDatabaseError', () => {
  it('explains a refused connection with the address and the command to run', () => {
    const original = withCode('ECONNREFUSED', 'connect ECONNREFUSED 127.0.0.1:5433');
    const explained = explainDatabaseError(original, URL_LOCAL);

    expect(explained).toBeInstanceOf(DatabaseUnavailableError);
    const error = explained as DatabaseUnavailableError;
    expect(error.message).toContain('Cannot connect to Postgres at localhost:5433 (ECONNREFUSED).');
    expect(error.message).toContain('infra/postgres/scripts/start.sh');
    expect(error.message).toContain('DATABASE_URL');
    expect(error.cause).toBe(original);
  });

  it('never repeats the user name or the password', () => {
    const error = explainDatabaseError(withCode('ECONNREFUSED'), URL_LOCAL) as Error;
    expect(error.message).not.toContain('hunter2-secret');
    expect(error.message).not.toContain('aivg:');
  });

  it.each([
    'ECONNREFUSED',
    'ECONNRESET',
    'ENOTFOUND',
    'EAI_AGAIN',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'ETIMEDOUT',
    'CONNECT_TIMEOUT',
  ])('treats %s as "Postgres cannot be reached"', (code) => {
    const explained = explainDatabaseError(withCode(code), URL_LOCAL);
    expect(explained).toBeInstanceOf(DatabaseUnavailableError);
    expect((explained as Error).message).toContain(`(${code})`);
  });

  it('finds the code when the query builder wraps the error in `cause`', () => {
    const wrapped = new Error('Failed query: select ...', {
      cause: new Error('inner', { cause: withCode('ECONNREFUSED') }),
    });
    expect(explainDatabaseError(wrapped, URL_LOCAL)).toBeInstanceOf(DatabaseUnavailableError);
  });

  it('finds the code when Node reports one error per address', () => {
    const aggregate = new AggregateError(
      [withCode('ECONNREFUSED', '::1'), withCode('ECONNREFUSED', '127.0.0.1')],
      'all addresses failed',
    );
    expect(explainDatabaseError(aggregate, URL_LOCAL)).toBeInstanceOf(DatabaseUnavailableError);
  });

  it('uses the default port when the address has none', () => {
    const error = explainDatabaseError(
      withCode('ENOTFOUND'),
      'postgres://aivg:pw@db.internal/aivg',
    ) as Error;
    expect(error.message).toContain('at db.internal:5432 ');
  });

  it('still explains the problem when the address cannot be read, without quoting it', () => {
    const error = explainDatabaseError(withCode('ECONNREFUSED'), 'not a url with pw-123') as Error;
    expect(error).toBeInstanceOf(DatabaseUnavailableError);
    expect(error.message).toContain('Cannot connect to Postgres at the address in DATABASE_URL');
    expect(error.message).not.toContain('pw-123');
  });

  it.each([
    ['a refused password', withCode('28P01', 'password authentication failed for user "aivg"')],
    ['a missing table', withCode('42P01', 'relation "tenants" does not exist')],
    ['an error without a code', new Error('something else')],
  ])('leaves %s unchanged', (_name, original) => {
    expect(explainDatabaseError(original, URL_LOCAL)).toBe(original);
  });

  it.each([
    ['a string', 'ECONNREFUSED'],
    ['null', null],
    ['undefined', undefined],
  ])('leaves %s unchanged', (_name, original) => {
    expect(explainDatabaseError(original, URL_LOCAL)).toBe(original);
  });

  it('leaves every error unchanged when the app runs without Postgres', () => {
    const original = withCode('ECONNREFUSED');
    expect(explainDatabaseError(original, undefined)).toBe(original);
  });

  it('stops on an error whose cause points back to itself', () => {
    const loop: Error & { cause?: unknown } = new Error('loop');
    loop.cause = loop;
    expect(explainDatabaseError(loop, URL_LOCAL)).toBe(loop);
  });
});

/** A port on this machine that nothing listens on: opened, read, closed. */
async function closedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('no port'));
        return;
      }
      server.close(() => resolve(address.port));
    });
  });
}

describe('bootstrapRuntime with Postgres stopped', () => {
  afterAll(async () => {
    await closeConnection();
  });

  it('fails with the explained error, not with the raw network error', async () => {
    const port = await closedPort();
    const config = loadConfig({
      NODE_ENV: 'test',
      SERVICE_NAME: 'all',
      BASE_URL: 'http://localhost:3000',
      API_KEY_OPERATOR: 'test-operator-key-0000000000000000000001',
      API_KEY_ADMIN: 'test-admin-key-00000000000000000000000002',
      DATABASE_URL: `postgres://aivg:hunter2-secret@127.0.0.1:${port}/aivg`,
      REDIS_URL: 'redis://localhost:6379',
      STORAGE_ENDPOINT: 'http://localhost:9000',
      STORAGE_REGION: 'us-east-1',
      STORAGE_BUCKET: 'b',
      STORAGE_ACCESS_KEY_ID: 'k',
      STORAGE_SECRET_ACCESS_KEY: 's',
      LLM_DEFAULT_VENDOR: 'mock',
      IMAGE_DEFAULT_VENDOR: 'mock',
      VOICE_DEFAULT_VENDOR: 'mock',
      VIDEO_DEFAULT_VENDOR: 'mock',
      LIPSYNC_DEFAULT_VENDOR: 'mock',
      SUBTITLE_DEFAULT_VENDOR: 'mock',
      EDITING_DEFAULT_VENDOR: 'mock',
      WEBHOOK_INBOUND_SECRET: 's3cret',
      COST_PER_ASSET_USD_DEFAULT: '0.5',
      COST_PER_PERSONA_DAILY_USD_DEFAULT: '25',
      COST_TENANT_MONTHLY_USD_DEFAULT: '1000',
    });
    const logger = createLogger({ service: 'test', level: 'fatal' });

    const failure = await bootstrapRuntime({ config, logger }).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(DatabaseUnavailableError);
    const message = (failure as Error).message;
    expect(message).toContain(`Cannot connect to Postgres at 127.0.0.1:${port} (ECONNREFUSED).`);
    expect(message).toContain('infra/postgres/scripts/start.sh');
    expect(message).not.toContain('hunter2-secret');
  });
});
