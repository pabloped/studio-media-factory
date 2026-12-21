import { describe, expect, it } from 'vitest';
import { getLogContext, withLogContext } from './index.js';

describe('log context', () => {
  it('propagates correlation id within an async scope', async () => {
    await withLogContext({ correlationId: 'abc-123' }, async () => {
      expect(getLogContext().correlationId).toBe('abc-123');
      await new Promise((resolve) => setImmediate(resolve));
      expect(getLogContext().correlationId).toBe('abc-123');
    });
    expect(getLogContext().correlationId).toBeUndefined();
  });

  it('merges nested contexts', () => {
    withLogContext({ correlationId: 'outer' }, () => {
      withLogContext({ tenantId: 't_1' }, () => {
        const ctx = getLogContext();
        expect(ctx.correlationId).toBe('outer');
        expect(ctx.tenantId).toBe('t_1');
      });
    });
  });
});
