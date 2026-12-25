import { isAppError, toProblemDetail, type ProblemDetail } from '@aivg/core';
import { ZodError, type ZodIssue } from 'zod';

/** A field of the request that was wrong, and why. */
export interface ProblemIssue {
  path: string;
  message: string;
}

export type ApiProblem = ProblemDetail & { issues?: ProblemIssue[] };

/**
 * The answer to a request that failed. A request the app cannot accept gets
 * a 400 that names each field that is wrong, whether the route checked the
 * body itself or let the schema throw. Anything unexpected is a 500 that
 * says nothing about the inside of the app.
 */
export function toApiProblem(error: unknown): ApiProblem {
  if (error instanceof ZodError) {
    return {
      type: 'https://errors.aivg/Validation',
      title: 'Validation',
      status: 400,
      detail: 'Invalid request',
      code: 'Validation',
      issues: toIssues(error.issues),
    };
  }
  const problem = toProblemDetail(error);
  if (isAppError(error) && error.errorClass === 'Validation') {
    const issues = error.details['issues'];
    if (Array.isArray(issues) && issues.length > 0) {
      return { ...problem, issues: toIssues(issues as ZodIssue[]) };
    }
  }
  return problem;
}

function toIssues(issues: readonly ZodIssue[]): ProblemIssue[] {
  return issues.map((issue) => ({
    path: Array.isArray(issue.path) ? issue.path.join('.') : '',
    message: typeof issue.message === 'string' ? issue.message : 'invalid',
  }));
}
