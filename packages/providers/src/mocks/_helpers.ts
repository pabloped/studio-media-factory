import type { CallTelemetry } from '../common.js';

export const MOCK_VENDOR = 'mock';

export function fakeTelemetry(model: string, unitType: CallTelemetry['unitType']): CallTelemetry {
  return {
    vendor: MOCK_VENDOR,
    model,
    latencyMs: 1,
    costUSD: 0,
    inputUnits: 0,
    outputUnits: 0,
    unitType,
  };
}

export function deterministicPath(prefix: string, salt: string, ext: string): string {
  const slug = Buffer.from(salt).toString('base64url').slice(0, 24);
  return `${prefix}/${slug}.${ext}`;
}
