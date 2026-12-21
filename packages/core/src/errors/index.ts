export type ErrorClass =
  | 'RateLimited'
  | 'Transient'
  | 'Validation'
  | 'ContentRefused'
  | 'AuthExpired'
  | 'PolicyRejected'
  | 'NotFound'
  | 'IdentityNotSupported'
  | 'LowConfidence'
  | 'Fatal';

export interface AppErrorOptions {
  cause?: unknown;
  retryable?: boolean;
  details?: Record<string, unknown>;
}

export abstract class AppError extends Error {
  abstract readonly errorClass: ErrorClass;
  readonly retryable: boolean;
  readonly details: Record<string, unknown>;
  override readonly cause: unknown;

  constructor(message: string, options: AppErrorOptions = {}) {
    super(message);
    this.name = this.constructor.name;
    this.retryable = options.retryable ?? false;
    this.details = options.details ?? {};
    this.cause = options.cause;
  }
}

export class ValidationError extends AppError {
  readonly errorClass = 'Validation' as const;
  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, { retryable: false, ...options });
  }
}

export class NotFoundError extends AppError {
  readonly errorClass = 'NotFound' as const;
  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, { retryable: false, ...options });
  }
}

export class TransientError extends AppError {
  readonly errorClass = 'Transient' as const;
  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, { retryable: true, ...options });
  }
}

export class RateLimitedError extends AppError {
  readonly errorClass = 'RateLimited' as const;
  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, { retryable: true, ...options });
  }
}

export class ContentRefusedError extends AppError {
  readonly errorClass = 'ContentRefused' as const;
  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, { retryable: false, ...options });
  }
}

export class AuthExpiredError extends AppError {
  readonly errorClass = 'AuthExpired' as const;
  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, { retryable: false, ...options });
  }
}

export class PolicyRejectedError extends AppError {
  readonly errorClass = 'PolicyRejected' as const;
  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, { retryable: false, ...options });
  }
}

export class FatalError extends AppError {
  readonly errorClass = 'Fatal' as const;
  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, { retryable: false, ...options });
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export interface ProblemDetail {
  type: string;
  title: string;
  status: number;
  detail: string;
  code: ErrorClass | 'InternalError';
}

const STATUS_BY_CLASS: Record<ErrorClass, number> = {
  RateLimited: 429,
  Transient: 503,
  Validation: 400,
  ContentRefused: 422,
  AuthExpired: 401,
  PolicyRejected: 422,
  NotFound: 404,
  IdentityNotSupported: 422,
  LowConfidence: 422,
  Fatal: 500,
};

export function toProblemDetail(error: unknown): ProblemDetail {
  if (isAppError(error)) {
    return {
      type: `https://errors.aivg/${error.errorClass}`,
      title: error.errorClass,
      status: STATUS_BY_CLASS[error.errorClass],
      detail: error.message,
      code: error.errorClass,
    };
  }
  return {
    type: 'https://errors.aivg/InternalError',
    title: 'Internal Server Error',
    status: 500,
    detail: 'An unexpected error occurred.',
    code: 'InternalError',
  };
}
