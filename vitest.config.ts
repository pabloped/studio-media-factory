import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'services/*/src/**/*.test.ts'],
    environment: 'node',
    globals: false,
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts', 'services/*/src/**/*.ts'],
      exclude: [
        '**/*.test.ts',
        '**/index.ts',
        '**/main.ts',
        '**/*.d.ts',
        // Folders that hold no code of the app. The data folder of Postgres
        // belongs to another user and cannot even be listed.
        'infra/**',
        'data/**',
        'tmp/**',
        'docs/**',
      ],
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: 'tmp/coverage',
      // The minimum is enforced where the whole suite runs, which needs
      // Postgres (TEST_DATABASE_URL). CI always has it. Without it the
      // Postgres tests are skipped and the figures are lower.
      ...(process.env.TEST_DATABASE_URL && {
        thresholds: { lines: 80, statements: 80, functions: 85, branches: 80 },
      }),
    },
  },
  resolve: {
    alias: {
      '@aivg/core': here('./packages/core/src/index.ts'),
      '@aivg/domain': here('./packages/domain/src/index.ts'),
      '@aivg/providers': here('./packages/providers/src/index.ts'),
      '@aivg/queue': here('./packages/queue/src/index.ts'),
      '@aivg/contracts': here('./packages/contracts/src/index.ts'),
      '@aivg/persistence': here('./packages/persistence/src/index.ts'),
      '@aivg/prompts': here('./packages/prompts/src/index.ts'),
      '@aivg/routing': here('./packages/routing/src/index.ts'),
      '@aivg/orchestrator': here('./packages/orchestrator/src/index.ts'),
      '@aivg/runtime': here('./packages/runtime/src/index.ts'),
      '@aivg/agent-tools': here('./packages/agent-tools/src/index.ts'),
      '@aivg/agent': here('./packages/agent/src/index.ts'),
      '@aivg/worker': here('./services/worker/src/workers/index.ts'),
    },
  },
});
