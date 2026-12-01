import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // The CLI runs in child processes (tests/cli.test.ts checks exit codes and
      // streams of the real program), which v8 coverage of the test process cannot see.
      exclude: ['src/cli.ts'],
      reporter: ['text', 'text-summary'],
      // Enforced by `npm run test:coverage`; at or above the 1.2.0 c8 thresholds (96/100/91/96).
      thresholds: {
        lines: 98,
        functions: 100,
        branches: 95,
        statements: 98,
      },
    },
  },
});
