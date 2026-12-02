/**
 * Integration tests for the CLI (src/cli.ts, run through tsx).
 *
 * Every test runs the real CLI in a child process inside its own temporary
 * working directory and asserts the exit status plus the exact stream
 * (stdout/stderr) the output must appear on.
 */

import { describe, it, beforeEach, afterEach } from 'vitest';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as crypto from '../src/crypto';
import { version } from '../package.json';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.join(__dirname, '..', 'src', 'cli.ts');
// Absolute, because the CLI runs in temporary working directories
const TSX_LOADER = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
const ENOSPC_PRELOAD = path.join(__dirname, 'fixtures', 'enospc-preload.cjs');

/**
 * Runs the CLI and always returns { status, stdout, stderr }.
 * OXOG_ENV_KEY is removed from the environment unless explicitly passed.
 * @param {string[]} args
 * @param {{ cwd?: string, env?: Record<string, string>, nodeArgs?: string[], input?: string }} [options]
 */
function run(
  args: string[],
  {
    cwd,
    env = {},
    nodeArgs = [],
    input,
  }: { cwd?: string; env?: Record<string, string>; nodeArgs?: string[]; input?: string } = {}
): { status: number | null; stdout: string; stderr: string } {
  const childEnv = { ...process.env };
  delete childEnv.OXOG_ENV_KEY;
  delete childEnv.NO_COLOR;
  Object.assign(childEnv, env);
  const result = spawnSync(
    process.execPath,
    [...nodeArgs, '--import', TSX_LOADER, CLI_PATH, ...args],
    {
      cwd,
      env: childEnv,
      encoding: 'utf8',
      input,
    }
  );
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function makeTempDir(): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'env-lock-cli-')));
}

const ANSI = /\x1b\[/;

describe('CLI - Help and version', () => {
  for (const args of [['help'], ['--help'], ['-h'], [], ['encrypt', '--help'], ['decrypt', '-h']]) {
    it(`shows help with ${JSON.stringify(args)} and exits 0`, () => {
      const result = run(args);
      assert.strictEqual(result.status, 0);
      assert.ok(result.stdout.includes('@oxog/env-lock'));
      assert.ok(result.stdout.includes('USAGE'));
      assert.ok(result.stdout.includes('--force'));
      assert.strictEqual(result.stderr, '');
    });
  }

  for (const args of [['--version'], ['-v'], ['version'], ['encrypt', '--version']]) {
    it(`prints the package version with ${JSON.stringify(args)}`, () => {
      const result = run(args);
      assert.strictEqual(result.status, 0);
      assert.strictEqual(result.stdout, `${version}\n`);
    });
  }

  it('does not emit ANSI colors when output is not a terminal', () => {
    const result = run(['help']);
    assert.ok(!ANSI.test(result.stdout));
  });
});

describe('CLI - Generate Key Command', () => {
  it('should generate key with "generate-key" command', () => {
    const result = run(['generate-key']);
    assert.strictEqual(result.status, 0);
    assert.ok(result.stdout.includes('OXOG_ENV_KEY='));
    assert.ok(result.stdout.includes('Generated new encryption key'));
  });

  it('should generate key with "genkey" alias', () => {
    const result = run(['genkey']);
    assert.strictEqual(result.status, 0);
    assert.ok(result.stdout.includes('OXOG_ENV_KEY='));
  });

  it('should generate a valid 64-character hex key on its own line', () => {
    const result = run(['generate-key']);
    const match = result.stdout.match(/^OXOG_ENV_KEY=([0-9a-f]{64})$/m);
    assert.ok(match);
  });
});

describe('CLI - Encrypt Command', () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTempDir();
    fs.writeFileSync(path.join(dir, '.env'), 'TEST_VAR1=value1\nTEST_VAR2=value2');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('encrypts .env to .env.lock by default and prints a new key', () => {
    const result = run(['encrypt'], { cwd: dir });
    assert.strictEqual(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes('Encrypted'));
    assert.ok(result.stdout.includes('Generated a new key'));
    const key = result.stdout.match(/^OXOG_ENV_KEY=([0-9a-f]{64})$/m)![1]!;
    const lock = fs.readFileSync(path.join(dir, '.env.lock'), 'utf8');
    assert.strictEqual(crypto.decrypt(lock, key), 'TEST_VAR1=value1\nTEST_VAR2=value2');
  });

  it('writes the 1.0.0-compatible IV:TAG:DATA format', () => {
    const key = crypto.generateKey();
    run(['encrypt', '--key', key], { cwd: dir });
    const parts = fs.readFileSync(path.join(dir, '.env.lock'), 'utf8').split(':');
    assert.strictEqual(parts.length, 3);
    assert.match(parts[0]!, /^[0-9a-f]{24}$/);
    assert.match(parts[1]!, /^[0-9a-f]{32}$/);
  });

  it('uses the provided key (--key and -k) and does not print it', () => {
    for (const flag of ['--key', '-k']) {
      const key = crypto.generateKey();
      const result = run(['encrypt', flag, key, '--force'], { cwd: dir });
      assert.strictEqual(result.status, 0, result.stderr);
      assert.ok(!result.stdout.includes('Generated a new key'));
      assert.ok(!result.stdout.includes(key));
      assert.ok(
        crypto
          .decrypt(fs.readFileSync(path.join(dir, '.env.lock'), 'utf8'), key)
          .includes('TEST_VAR1')
      );
    }
  });

  it('accepts --option=value syntax', () => {
    const key = crypto.generateKey();
    const result = run(['encrypt', `--key=${key}`, '--output=out.lock'], { cwd: dir });
    assert.strictEqual(result.status, 0, result.stderr);
    assert.ok(fs.existsSync(path.join(dir, 'out.lock')));
  });

  it('uses OXOG_ENV_KEY from the environment', () => {
    const key = crypto.generateKey();
    const result = run(['encrypt'], { cwd: dir, env: { OXOG_ENV_KEY: key } });
    assert.strictEqual(result.status, 0, result.stderr);
    assert.ok(!result.stdout.includes('OXOG_ENV_KEY='));
    assert.ok(
      crypto
        .decrypt(fs.readFileSync(path.join(dir, '.env.lock'), 'utf8'), key)
        .includes('TEST_VAR2')
    );
  });

  it('reads the key from --key-file (trailing newline allowed, file may be outside cwd)', () => {
    const keyDir = makeTempDir();
    try {
      const key = crypto.generateKey();
      const keyFile = path.join(keyDir, 'key');
      fs.writeFileSync(keyFile, `${key}\n`);
      const result = run(['encrypt', '--key-file', keyFile], { cwd: dir });
      assert.strictEqual(result.status, 0, result.stderr);
      assert.ok(!result.stdout.includes(key));
      assert.ok(
        crypto
          .decrypt(fs.readFileSync(path.join(dir, '.env.lock'), 'utf8'), key)
          .includes('TEST_VAR1')
      );
    } finally {
      fs.rmSync(keyDir, { recursive: true, force: true });
    }
  });

  it('rejects --key together with --key-file, and unreadable key files', () => {
    const both = run(['encrypt', '--key', crypto.generateKey(), '--key-file', 'k'], { cwd: dir });
    assert.strictEqual(both.status, 1);
    assert.match(both.stderr, /either --key or --key-file/);
    const missing = run(['encrypt', '--key-file', 'missing-key-file'], { cwd: dir });
    assert.strictEqual(missing.status, 1);
    assert.match(missing.stderr, /Failed to read key file \(ENOENT\)/);
  });

  it('supports -i and -o shorthands', () => {
    fs.writeFileSync(path.join(dir, 'custom.env'), 'A=1');
    const key = crypto.generateKey();
    const result = run(['encrypt', '-k', key, '-i', 'custom.env', '-o', 'custom.lock'], {
      cwd: dir,
    });
    assert.strictEqual(result.status, 0, result.stderr);
    assert.strictEqual(
      crypto.decrypt(fs.readFileSync(path.join(dir, 'custom.lock'), 'utf8'), key),
      'A=1'
    );
  });

  it('warns on stderr about an empty input file but still encrypts it', () => {
    fs.writeFileSync(path.join(dir, '.env'), '');
    const result = run(['encrypt', '--key', crypto.generateKey()], { cwd: dir });
    assert.strictEqual(result.status, 0);
    assert.match(result.stderr, /Input file is empty/);
    assert.ok(fs.existsSync(path.join(dir, '.env.lock')));
  });
});

describe('CLI - Overwrite protection', () => {
  let dir: string;
  let key: string;
  let original: string;

  beforeEach(() => {
    dir = makeTempDir();
    key = crypto.generateKey();
    fs.writeFileSync(path.join(dir, '.env'), 'SECRET=one');
    assert.strictEqual(run(['encrypt', '--key', key], { cwd: dir }).status, 0);
    original = fs.readFileSync(path.join(dir, '.env.lock'), 'utf8');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('refuses to replace an existing lock with one under a newly generated key', () => {
    // Regression: `env-lock encrypt` without a key used to overwrite the lock
    // with a fresh key, so the old key could no longer open it.
    const result = run(['encrypt'], { cwd: dir });
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /already exists/);
    assert.match(result.stderr, /--force/);
    assert.strictEqual(fs.readFileSync(path.join(dir, '.env.lock'), 'utf8'), original);
  });

  it('refuses to replace a lock that the given key cannot decrypt', () => {
    const result = run(['encrypt', '--key', crypto.generateKey()], { cwd: dir });
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /cannot be decrypted with this key/);
    assert.strictEqual(fs.readFileSync(path.join(dir, '.env.lock'), 'utf8'), original);
  });

  it('refuses to replace a file that is not a lock file', () => {
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'important notes');
    const result = run(['encrypt', '--key', key, '-o', 'notes.txt'], { cwd: dir });
    assert.strictEqual(result.status, 1);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'notes.txt'), 'utf8'), 'important notes');
  });

  it('re-encrypts in place when the same key is used (edit .env, run encrypt again)', () => {
    fs.writeFileSync(path.join(dir, '.env'), 'SECRET=two');
    const result = run(['encrypt'], { cwd: dir, env: { OXOG_ENV_KEY: key } });
    assert.strictEqual(result.status, 0, result.stderr);
    assert.strictEqual(
      crypto.decrypt(fs.readFileSync(path.join(dir, '.env.lock'), 'utf8'), key),
      'SECRET=two'
    );
  });

  it('overwrites with --force / -f (key rotation)', () => {
    for (const flag of ['--force', '-f']) {
      const newKey = crypto.generateKey();
      const result = run(['encrypt', '--key', newKey, flag], { cwd: dir });
      assert.strictEqual(result.status, 0, result.stderr);
      assert.strictEqual(
        crypto.decrypt(fs.readFileSync(path.join(dir, '.env.lock'), 'utf8'), newKey),
        'SECRET=one'
      );
    }
  });

  it('never encrypts a file onto itself, even with --force', () => {
    const result = run(['encrypt', '--key', key, '-i', '.env', '-o', '.env', '--force'], {
      cwd: dir,
    });
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /same file/);
    assert.strictEqual(fs.readFileSync(path.join(dir, '.env'), 'utf8'), 'SECRET=one');
  });
});

describe('CLI - Atomic writes', () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTempDir();
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('keeps the previous lock intact when the disk fills up mid-write', () => {
    // Regression: fs.writeFileSync truncated .env.lock first, so ENOSPC left
    // a half-written, undecryptable lock file behind.
    const key = crypto.generateKey();
    fs.writeFileSync(path.join(dir, '.env'), 'SECRET=one');
    assert.strictEqual(run(['encrypt', '--key', key], { cwd: dir }).status, 0);
    const original = fs.readFileSync(path.join(dir, '.env.lock'), 'utf8');

    fs.writeFileSync(path.join(dir, '.env'), 'SECRET=two');
    const result = run(['encrypt', '--key', key], {
      cwd: dir,
      nodeArgs: ['--require', ENOSPC_PRELOAD],
    });
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /Failed to write output file \(ENOSPC\)/);
    assert.strictEqual(fs.readFileSync(path.join(dir, '.env.lock'), 'utf8'), original);
    assert.strictEqual(crypto.decrypt(original, key), 'SECRET=one');
    assert.deepStrictEqual(
      fs.readdirSync(dir).sort(),
      ['.env', '.env.lock'],
      'no temp file left behind'
    );
  });

  it(
    'preserves the permission bits of an existing lock file',
    { skip: process.platform === 'win32' },
    () => {
      const key = crypto.generateKey();
      fs.writeFileSync(path.join(dir, '.env'), 'SECRET=one');
      run(['encrypt', '--key', key], { cwd: dir });
      fs.chmodSync(path.join(dir, '.env.lock'), 0o640);
      assert.strictEqual(run(['encrypt', '--key', key], { cwd: dir }).status, 0);
      assert.strictEqual(fs.statSync(path.join(dir, '.env.lock')).mode & 0o777, 0o640);
    }
  );

  it(
    'replaces a symlinked output instead of writing through it',
    { skip: process.platform === 'win32' },
    () => {
      const key = crypto.generateKey();
      fs.writeFileSync(path.join(dir, '.env'), 'SECRET=one');
      fs.writeFileSync(path.join(dir, 'target.lock'), crypto.encrypt('OLD=1', key));
      fs.symlinkSync(path.join(dir, 'target.lock'), path.join(dir, '.env.lock'));
      assert.strictEqual(run(['encrypt', '--key', key], { cwd: dir }).status, 0);
      assert.ok(!fs.lstatSync(path.join(dir, '.env.lock')).isSymbolicLink());
      assert.strictEqual(
        crypto.decrypt(fs.readFileSync(path.join(dir, 'target.lock'), 'utf8'), key),
        'OLD=1'
      );
    }
  );

  it('reports write errors (missing output directory) on stderr', () => {
    fs.writeFileSync(path.join(dir, '.env'), 'KEY=value');
    const result = run(
      ['encrypt', '--key', crypto.generateKey(), '--output', 'nonexistent_dir/output.lock'],
      { cwd: dir }
    );
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /Failed to write output file \(ENOENT\)/);
  });
});

describe('CLI - Decrypt Command', () => {
  let dir: string;
  let key: string;
  const content = 'DECRYPT_TEST=success\nANOTHER_VAR=value';

  beforeEach(() => {
    dir = makeTempDir();
    key = crypto.generateKey();
    fs.writeFileSync(path.join(dir, '.env.lock'), crypto.encrypt(content, key));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('prints exactly the plaintext on stdout (--key, -k, OXOG_ENV_KEY, --key-file)', () => {
    fs.writeFileSync(path.join(dir, 'key.txt'), `${key}\n`);
    /** @type {Array<[string[], Record<string, string>]>} */
    const variants: Array<[string[], Record<string, string>]> = [
      [['decrypt', '--key', key], {}],
      [['decrypt', '-k', key], {}],
      [['decrypt'], { OXOG_ENV_KEY: key }],
      [['decrypt', '--key-file', 'key.txt'], {}],
    ];
    for (const [args, env] of variants) {
      const result = run(args, { cwd: dir, env });
      assert.strictEqual(result.status, 0, result.stderr);
      assert.strictEqual(result.stdout, `${content}\n`);
      assert.strictEqual(result.stderr, '');
    }
  });

  it('supports -i for a custom input file', () => {
    fs.renameSync(path.join(dir, '.env.lock'), path.join(dir, 'prod.lock'));
    const result = run(['decrypt', '-k', key, '-i', 'prod.lock'], { cwd: dir });
    assert.strictEqual(result.status, 0);
    assert.strictEqual(result.stdout, `${content}\n`);
  });

  it('decrypts v1 envelopes written by 1.1.0 development builds', () => {
    const payload = crypto.encrypt(content, key);
    const checksum = createHash('sha256').update(payload).digest('hex');
    fs.writeFileSync(path.join(dir, '.env.lock'), `v1|1763700000000|${checksum}|${payload}\n`);
    const result = run(['decrypt', '-k', key], { cwd: dir });
    assert.strictEqual(result.status, 0, result.stderr);
    assert.strictEqual(result.stdout, `${content}\n`);
  });

  it('fails with exit 1 and nothing on stdout for a wrong key', () => {
    // Regression: errors were printed on stdout, so `env-lock decrypt > .env`
    // wrote the error message into .env.
    const result = run(['decrypt', '--key', crypto.generateKey()], { cwd: dir });
    assert.strictEqual(result.status, 1);
    assert.strictEqual(result.stdout, '');
    assert.match(
      result.stderr,
      /Decryption failed: wrong key, or the file is corrupted or was modified/
    );
    assert.ok(!ANSI.test(result.stderr));
  });

  it('fails loudly for a tampered lock file', () => {
    const lock = fs.readFileSync(path.join(dir, '.env.lock'), 'utf8');
    const tampered = lock.slice(0, -1) + (lock.endsWith('0') ? '1' : '0');
    fs.writeFileSync(path.join(dir, '.env.lock'), tampered);
    const result = run(['decrypt', '--key', key], { cwd: dir });
    assert.strictEqual(result.status, 1);
    assert.strictEqual(result.stdout, '');
    assert.match(result.stderr, /Decryption failed/);
  });

  it('fails when the key is missing', () => {
    const result = run(['decrypt'], { cwd: dir });
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /Decryption key not provided/);
  });

  it('fails for an empty lock file', () => {
    fs.writeFileSync(path.join(dir, '.env.lock'), '');
    const result = run(['decrypt', '--key', key], { cwd: dir });
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /Input file is empty/);
  });

  it('fails for a missing lock file', () => {
    const result = run(['decrypt', '--key', key, '--input', 'nonexistent_file.lock'], { cwd: dir });
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /File not found: nonexistent_file\.lock/);
  });

  it(
    'reports unreadable lock files',
    { skip: process.platform === 'win32' || process.getuid?.() === 0 },
    () => {
      fs.chmodSync(path.join(dir, '.env.lock'), 0o000);
      const result = run(['decrypt', '--key', key], { cwd: dir });
      assert.strictEqual(result.status, 1);
      assert.match(result.stderr, /Failed to read input file \(EACCES\)/);
    }
  );
});

describe('CLI - Encrypt/Decrypt Round Trip', () => {
  it('should maintain data integrity through encrypt/decrypt cycle', () => {
    const dir = makeTempDir();
    try {
      const original = [
        'DATABASE_URL=postgresql://localhost:5432/mydb',
        'API_KEY=sk_test_1234567890abcdef',
        'SECRET_TOKEN="my-secret-token-with-special-chars!@#$%"',
        'MULTILINE="line1\\nline2\\nline3"',
        'EMPTY_VALUE=',
        'export EXPORTED=1',
      ].join('\n');
      fs.writeFileSync(path.join(dir, '.env'), original);
      const key = crypto.generateKey();
      assert.strictEqual(run(['encrypt', '--key', key], { cwd: dir }).status, 0);
      const result = run(['decrypt', '--key', key], { cwd: dir });
      assert.strictEqual(result.stdout, `${original}\n`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('CLI - Error Cases', () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTempDir();
    fs.writeFileSync(path.join(dir, '.env'), 'KEY=value');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('should show error for unknown command', () => {
    const result = run(['unknown-command'], { cwd: dir });
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /Unknown command: unknown-command/);
  });

  it('should show error for unknown option', () => {
    const result = run(['encrypt', '--bogus'], { cwd: dir });
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /Unknown option: --bogus/);
  });

  it('should show error for an unexpected extra argument', () => {
    const result = run(['encrypt', 'extra'], { cwd: dir });
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /Unexpected argument: extra/);
  });

  it('should show error for invalid key format in encrypt and decrypt', () => {
    for (const command of ['encrypt', 'decrypt']) {
      fs.writeFileSync(path.join(dir, '.env.lock'), 'a:b:c');
      const result = run([command, '--key', 'invalidkey', '--force'], { cwd: dir });
      assert.strictEqual(result.status, 1);
      assert.match(result.stderr, /Invalid key format/);
    }
    assert.strictEqual(fs.readFileSync(path.join(dir, '.env.lock'), 'utf8'), 'a:b:c');
  });

  it('should show error when input file does not exist for encrypt', () => {
    const result = run(['encrypt', '--input', 'nonexistent_file.env'], { cwd: dir });
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /File not found/);
  });

  it('should show error when an option is missing its value', () => {
    for (const args of [
      ['encrypt', '--key'],
      ['encrypt', '--key', '--input', '.env'],
      ['encrypt', '--output='],
      ['decrypt', '-i'],
    ]) {
      const result = run(args, { cwd: dir });
      assert.strictEqual(result.status, 1, JSON.stringify(args));
      assert.match(result.stderr, /requires a value/);
    }
  });

  it('rejects paths that escape the working directory', () => {
    const result = run(['encrypt', '--key', crypto.generateKey(), '--input', '../.env'], {
      cwd: dir,
    });
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /Path traversal detected/);
  });
});

describe('CLI - Symlink Security Tests', () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTempDir();
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it(
    'should reject symlink directory pointing outside cwd for output',
    { skip: process.platform === 'win32' },
    () => {
      fs.writeFileSync(path.join(dir, '.env'), 'KEY=value');
      const outside = makeTempDir();
      try {
        fs.symlinkSync(outside, path.join(dir, 'symlink-dir'));
        const result = run(
          ['encrypt', '--key', crypto.generateKey(), '--output', 'symlink-dir/output.lock'],
          { cwd: dir }
        );
        assert.strictEqual(result.status, 1);
        assert.match(result.stderr, /Path must be within current directory/);
        assert.deepStrictEqual(fs.readdirSync(outside), []);
      } finally {
        fs.rmSync(outside, { recursive: true, force: true });
      }
    }
  );

  it(
    'should reject an input symlink pointing outside cwd',
    { skip: process.platform === 'win32' },
    () => {
      const outside = makeTempDir();
      try {
        fs.writeFileSync(path.join(outside, '.env'), 'KEY=value');
        fs.symlinkSync(path.join(outside, '.env'), path.join(dir, '.env'));
        const result = run(['encrypt', '--key', crypto.generateKey()], { cwd: dir });
        assert.strictEqual(result.status, 1);
        assert.match(result.stderr, /Path must be within current directory/);
      } finally {
        fs.rmSync(outside, { recursive: true, force: true });
      }
    }
  );

  it(
    'should allow symlink within cwd for input files',
    { skip: process.platform === 'win32' },
    () => {
      fs.writeFileSync(path.join(dir, 'actual.env'), 'SYMLINK_TEST=value123');
      fs.symlinkSync(path.join(dir, 'actual.env'), path.join(dir, 'link.env'));
      const key = crypto.generateKey();
      const result = run(['encrypt', '--key', key, '--input', 'link.env'], { cwd: dir });
      assert.strictEqual(result.status, 0, result.stderr);
      assert.strictEqual(
        crypto.decrypt(fs.readFileSync(path.join(dir, '.env.lock'), 'utf8'), key),
        'SYMLINK_TEST=value123'
      );
    }
  );
});
