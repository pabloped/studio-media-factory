export interface CircuitBreakerOptions {
  errorRatePct: number;
  cooldownMs: number;
  windowSize: number;
}

interface State {
  open: boolean;
  openedAt: number;
  history: boolean[];
}

/**
 * Per-(capability,vendor) circuit breaker. Trip when error rate over the last
 * N calls exceeds the threshold; close again after a cool-down window.
 */
export class CircuitBreakerRegistry {
  private readonly states = new Map<string, State>();
  constructor(private readonly options: CircuitBreakerOptions) {}

  private static key(capability: string, vendor: string): string {
    return `${capability}:${vendor}`;
  }

  isOpen(capability: string, vendor: string): boolean {
    const state = this.states.get(CircuitBreakerRegistry.key(capability, vendor));
    if (!state) return false;
    if (!state.open) return false;
    if (Date.now() - state.openedAt > this.options.cooldownMs) {
      state.open = false;
      state.history = [];
      return false;
    }
    return true;
  }

  record(capability: string, vendor: string, ok: boolean): void {
    const key = CircuitBreakerRegistry.key(capability, vendor);
    let state = this.states.get(key);
    if (!state) {
      state = { open: false, openedAt: 0, history: [] };
      this.states.set(key, state);
    }
    state.history.push(ok);
    if (state.history.length > this.options.windowSize) state.history.shift();
    if (state.history.length >= 5) {
      const failures = state.history.filter((h) => !h).length;
      const pct = (failures / state.history.length) * 100;
      if (pct >= this.options.errorRatePct) {
        state.open = true;
        state.openedAt = Date.now();
      }
    }
  }
}
