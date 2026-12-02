/**
 * README examples, verbatim. Every ```javascript block of README.md is reproduced
 * below between `README` markers, `require()` calls included, and run. `require` is
 * the fake declared in this file: `@oxog/env-lock` is the package source and `./app`
 * a recorded server, so the CommonJS examples type-check as written.
 *
 * Each test runs in its own temporary working directory with its own key and lock
 * files; `process.env` is restored afterwards. No real `.env` file or key is read.
 *
 * The drift guard at the bottom fails when the README changes without this file, and
 * checks that every name a README block takes from the package is exported.
 */
/* eslint-disable @typescript-eslint/no-floating-promises -- the README starts its server without awaiting it */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as envLockModule from '../../src/index';

const listen = vi.fn<(port: string | number) => void>();

/** The `require` the README examples call. */
function require(id: '@oxog/env-lock'): typeof envLockModule;
function require(id: './app'): { listen: (port: string | number) => void };
function require(id: string): unknown {
  if (id === '@oxog/env-lock') return envLockModule;
  if (id === './app') return { listen };
  throw new Error(`unexpected require('${id}')`);
}

const realCwd = process.cwd();
const realEnv = { ...process.env };
let dir: string;
let key: string;
let logs: string[];
let warnings: string[];
let errors: string[];

/** Write `content`, encrypted with this test's key, to `file` in the working directory. */
function lock(file: string, content: string): void {
  fs.writeFileSync(path.join(dir, file), envLockModule.encrypt(content, key));
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-lock-readme-'));
  process.chdir(dir);
  for (const name of Object.keys(process.env)) {
    if (name.startsWith('OXOG_') || ['DATABASE_URL', 'API_KEY', 'PORT'].includes(name)) {
      delete process.env[name];
    }
  }
  key = envLockModule.generateKey();
  process.env.OXOG_ENV_KEY = key;
  logs = [];
  warnings = [];
  errors = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    logs.push(args.map(String).join(' '));
  });
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
    warnings.push(args.map(String).join(' '));
  });
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errors.push(args.map(String).join(' '));
  });
  listen.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  process.chdir(realCwd);
  fs.rmSync(dir, { recursive: true, force: true });
  for (const name of Object.keys(process.env)) {
    if (!(name in realEnv)) delete process.env[name];
  }
  Object.assign(process.env, realEnv);
});

describe('README examples', () => {
  it('Quick Start: Synchronous', () => {
    lock('.env.lock', 'DATABASE_URL=postgres://localhost/app\nAPI_KEY=k-123');
    // README:begin
    // Load as early as possible in your application
    require('@oxog/env-lock').config();

    // Now use environment variables as normal
    console.log(process.env.DATABASE_URL);
    console.log(process.env.API_KEY);
    // README:end
    expect(logs).toEqual([
      '[env-lock] Successfully loaded 2 environment variable(s) from .env.lock',
      'postgres://localhost/app',
      'k-123',
    ]);
    expect(warnings).toEqual([]);
  });

  it('Quick Start: Asynchronous', async () => {
    lock('.env.lock', 'PORT=8080');
    // README:begin
    // For production servers - non-blocking I/O
    const envLock = require('@oxog/env-lock');

    async function startServer() {
      // Load environment variables without blocking
      await envLock.configAsync();

      // Now start your server
      const app = require('./app');
      app.listen(process.env.PORT || 3000);
    }

    startServer();
    // README:end
    await vi.waitFor(() => expect(listen).toHaveBeenCalledWith('8080'));

    // Without a lock file the server still starts, on the default port
    fs.rmSync(path.join(dir, '.env.lock'));
    delete process.env.PORT;
    listen.mockReset();
    await startServer();
    expect(listen).toHaveBeenCalledWith(3000);
    expect(warnings).toEqual(['[env-lock] Warning: .env.lock file not found. Skipping decryption.']);
  });

  it('Runtime API: config([options])', () => {
    lock('.env.lock', 'API_KEY=from-default');
    fs.mkdirSync(path.join(dir, 'custom'));
    lock('custom/.env.lock', 'API_KEY=from-custom\nDATABASE_URL=db');
    // The example's absolute path is read from the temporary directory
    const readFileSync = fs.readFileSync;
    vi.spyOn(fs, 'readFileSync').mockImplementation((file, options) =>
      readFileSync(file === '/custom/path/to/.env.lock' ? path.join(dir, 'custom/.env.lock') : file, options),
    );
    // README:begin
    const envLock = require('@oxog/env-lock');

    // Load with defaults
    envLock.config();

    // Load with options
    envLock.config({
      path: '/custom/path/to/.env.lock',
      override: false,  // Don't override existing env vars (default)
      silent: false     // Show warnings and errors (default)
    });
    // README:end
    // override: false keeps API_KEY from the first file and adds DATABASE_URL
    expect(process.env.API_KEY).toBe('from-default');
    expect(process.env.DATABASE_URL).toBe('db');
    expect(logs).toEqual([
      '[env-lock] Successfully loaded 1 environment variable(s) from .env.lock',
      '[env-lock] Successfully loaded 1 environment variable(s) from .env.lock',
    ]);
    expect(envLock.config({ path: '/custom/path/to/.env.lock', silent: true })).toEqual({
      API_KEY: 'from-custom',
      DATABASE_URL: 'db',
    });
    envLock.config({ path: '/custom/path/to/.env.lock', override: true, silent: true });
    expect(process.env.API_KEY).toBe('from-custom');
  });

  it('Advanced Usage: Direct Encryption/Decryption', () => {
    // README:begin
    const { encrypt, decrypt, generateKey } = require('@oxog/env-lock');

    // Generate a key
    const key = generateKey();
    console.log(key); // 64-character hex string

    // Encrypt data
    const plaintext = 'SECRET_KEY=my-secret-value';
    const encrypted = encrypt(plaintext, key);
    console.log(encrypted); // IV:AUTH_TAG:ENCRYPTED_DATA (hex)

    // Decrypt data
    const decrypted = decrypt(encrypted, key);
    console.log(decrypted); // SECRET_KEY=my-secret-value
    // README:end
    expect(logs[0]).toMatch(/^[0-9a-f]{64}$/);
    // 12-byte IV, 16-byte tag, then the ciphertext (as long as the plaintext)
    expect(logs[1]).toMatch(new RegExp(`^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]{${2 * plaintext.length}}$`));
    expect(logs[2]).toBe('SECRET_KEY=my-secret-value');
    expect(() => decrypt(encrypted, generateKey())).toThrow(/Decryption failed/);
  });

  it('Advanced Usage: Custom .env Parsing', () => {
    // README:begin
    const { parse, stringify } = require('@oxog/env-lock');

    // Parse .env content
    const parsed = parse('KEY=value\nOTHER_KEY=other value');
    console.log(parsed); // { KEY: 'value', OTHER_KEY: 'other value' }

    // Stringify to .env format
    const content = stringify({ KEY: 'value', OTHER_KEY: 'other value' });
    console.log(content); // KEY=value\nOTHER_KEY="other value"
    // README:end
    expect(parsed).toEqual({ KEY: 'value', OTHER_KEY: 'other value' });
    expect(content).toBe('KEY=value\nOTHER_KEY="other value"');
  });

  it('Best Practices: Multi-Environment Setup', () => {
    process.env.NODE_ENV = 'production';
    lock('.env.production.lock', 'API_KEY=prod');
    lock('.env.development.lock', 'API_KEY=dev');
    // README:begin
    const envLock = require('@oxog/env-lock');

    envLock.config({ path: `.env.${process.env.NODE_ENV}.lock` });
    // README:end
    expect(process.env.API_KEY).toBe('prod');
  });

  it('FAQ: What if OXOG_ENV_KEY is not set?', () => {
    delete process.env.OXOG_ENV_KEY;
    lock('.env.lock', 'API_KEY=k');
    expect(envLockModule.config()).toEqual({});
    expect(warnings).toEqual([
      '[env-lock] Warning: OXOG_ENV_KEY environment variable is not set. Skipping .env.lock decryption.',
    ]);
    expect(envLockModule.config({ silent: true })).toEqual({});
    expect(warnings).toHaveLength(1);
    expect(process.env.API_KEY).toBeUndefined();
  });
});

describe('README drift guard', () => {
  const readme = fs.readFileSync(path.resolve(realCwd, 'README.md'), 'utf8');
  const source = fs.readFileSync(path.resolve(realCwd, 'tests/readme/readme-examples.test.ts'), 'utf8');
  const blocks = [...readme.matchAll(/```(?:typescript|ts|tsx|js|javascript)\n([\s\S]*?)```/g)].map(
    (m) => m[1]!,
  );
  const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();
  /** README blocks that are not code to run, each with the reason (none so far). */
  const FRAGMENTS = new Map<string, string>();
  /** Every README line that loads the package, in order. */
  const README_REQUIRES = [
    "require('@oxog/env-lock').config();",
    "const envLock = require('@oxog/env-lock');",
    "const envLock = require('@oxog/env-lock');",
    "const { encrypt, decrypt, generateKey } = require('@oxog/env-lock');",
    "const { parse, stringify } = require('@oxog/env-lock');",
    "const envLock = require('@oxog/env-lock');",
  ];
  const requires = blocks.flatMap((block) =>
    block
      .split('\n')
      .filter((line) => line.includes("require('@oxog/env-lock')"))
      .map((line) => line.trim()),
  );

  it('every README example is reproduced verbatim in this file', () => {
    const reproduced = [...source.matchAll(/\/\/ README:begin\n([\s\S]*?)\/\/ README:end/g)].map(
      (m) => normalize(m[1]!),
    );
    const code = blocks.map(normalize).filter((text) => text !== '');
    expect(code.filter((text) => FRAGMENTS.has(text))).toEqual([...FRAGMENTS.keys()]);
    for (const text of code) {
      if (!FRAGMENTS.has(text)) expect(reproduced, text.slice(0, 60)).toContain(text);
    }
    expect(reproduced).toHaveLength(code.length - FRAGMENTS.size);
  });

  it('README lines that load the package are the recorded ones', () => {
    expect(requires).toEqual(README_REQUIRES);
  });

  it('every name a README block takes from the package is exported', () => {
    const entry = envLockModule as Record<string, unknown>;
    const names = new Set<string>();
    for (const block of blocks) {
      for (const m of block.matchAll(/const \{([^}]*)\} = require\('@oxog\/env-lock'\)/g)) {
        for (const name of m[1]!.split(',')) names.add(name.trim());
      }
      for (const m of block.matchAll(/(?:envLock|require\('@oxog\/env-lock'\))\.(\w+)\(/g)) {
        names.add(m[1]!);
      }
    }
    expect([...names].sort()).toEqual([
      'config',
      'configAsync',
      'decrypt',
      'encrypt',
      'generateKey',
      'parse',
      'stringify',
    ]);
    for (const name of names) expect(entry[name], name).toBeTypeOf('function');
    // `import envLock from '@oxog/env-lock'` (the default export) carries the same functions
    const defaultExport = envLockModule.default as Record<string, unknown>;
    for (const name of names) expect(defaultExport[name], name).toBe(entry[name]);
  });
});
