import { defineConfig } from 'tsup';

export default defineConfig([
  {
    // The library: the main entry plus the 1.x deep-import paths
    // (`@oxog/env-lock/src/crypto`, `@oxog/env-lock/src/parser`, `@oxog/env-lock/src/index`).
    entry: { index: 'src/index.ts', crypto: 'src/crypto.ts', parser: 'src/parser.ts' },
    format: ['esm', 'cjs'],
    dts: true,
    clean: true,
    // 1.x shipped untranspiled ES2022 sources for Node 16+.
    target: 'es2022',
    keepNames: true,
    platform: 'node',
    sourcemap: false,
    // Shared code goes to a chunk in both formats, so `@oxog/env-lock` and
    // `@oxog/env-lock/src/crypto` export the same function instances, as in 1.x.
    splitting: true,
    treeshake: false,
  },
  {
    // The CLI (bin/cli.js imports it); ESM only, never imported by consumers.
    entry: { cli: 'src/cli.ts' },
    format: ['esm'],
    dts: false,
    clean: false,
    target: 'es2022',
    keepNames: true,
    platform: 'node',
    sourcemap: false,
    splitting: false,
    treeshake: false,
  },
]);
