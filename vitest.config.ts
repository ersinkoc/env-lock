import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // src/cli.ts is only the executable shim (process.exitCode = runCli(argv)); the CLI
      // itself (src/cli-run.ts) is covered in-process by tests/cli-run.test.ts, and the
      // real program runs in child processes in tests/cli.test.ts.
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
