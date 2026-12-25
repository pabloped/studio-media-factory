import { describe, expect, it } from 'vitest';
import { newPrefixedId, newUuid } from '../ids/index.js';
import {
  AuthExpiredError,
  ContentRefusedError,
  FatalError,
  NotFoundError,
  PolicyRejectedError,
  RateLimitedError,
  TransientError,
  ValidationError,
  isAppError,
  toProblemDetail,
} from './index.js';

describe('the error classes of the app', () => {
  it.each([
    [new TransientError('x'), 'Transient', true, 503],
    [new RateLimitedError('x'), 'RateLimited', true, 429],
    [new ValidationError('x'), 'Validation', false, 400],
    [new NotFoundError('x'), 'NotFound', false, 404],
    [new AuthExpiredError('x'), 'AuthExpired', false, 401],
    [new ContentRefusedError('x'), 'ContentRefused', false, 422],
    [new PolicyRejectedError('x'), 'PolicyRejected', false, 422],
    [new FatalError('x'), 'Fatal', false, 500],
  ] as const)(
    '%s: class %s, retried %s, answered with %i',
    (error, errorClass, retryable, status) => {
      expect(error.errorClass).toBe(errorClass);
      expect(error.retryable).toBe(retryable);
      expect(isAppError(error)).toBe(true);
      expect(toProblemDetail(error)).toEqual({
        type: `https://errors.aivg/${errorClass}`,
        title: errorClass,
        status,
        detail: 'x',
        code: errorClass,
      });
    },
  );

  it('is an Error with its own name, its cause and its details', () => {
    const cause = new Error('socket hang up');
    const error = new TransientError('The provider is busy', { cause, details: { vendor: 'x' } });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('TransientError');
    expect(error.message).toBe('The provider is busy');
    expect(error.cause).toBe(cause);
    expect(error.details).toEqual({ vendor: 'x' });
    expect(new FatalError('x').details).toEqual({});
  });

  it('lets a caller say that one error should be retried, or not', () => {
    expect(new FatalError('x', { retryable: true }).retryable).toBe(true);
    expect(new TransientError('x', { retryable: false }).retryable).toBe(false);
  });

  it.each([
    new Error('plain'),
    new TypeError('x'),
    'a string',
    null,
    undefined,
    { errorClass: 'Fatal' },
  ])('does not take %s for one of its errors', (value) => {
    expect(isAppError(value)).toBe(false);
  });

  it('answers anything else as a server error that says nothing of its cause', () => {
    for (const value of [new Error('password=hunter2 at /srv/app/db.ts:41'), 'a string', null]) {
      expect(toProblemDetail(value)).toEqual({
        type: 'https://errors.aivg/InternalError',
        title: 'Internal Server Error',
        status: 500,
        detail: 'An unexpected error occurred.',
        code: 'InternalError',
      });
    }
  });
});

describe('ids', () => {
  it('makes an id with its prefix and 32 hexadecimal characters', () => {
    expect(newPrefixedId('p')).toMatch(/^p_[0-9a-f]{32}$/);
    expect(newPrefixedId('rev')).toMatch(/^rev_[0-9a-f]{32}$/);
    expect(newUuid()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('never makes the same id twice', () => {
    const ids = new Set(Array.from({ length: 2_000 }, () => newPrefixedId('a')));
    expect(ids.size).toBe(2_000);
  });
});
