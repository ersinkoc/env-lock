/**
 * In-process tests of the CLI (runCli in src/cli-run.ts).
 *
 * tests/cli.test.ts runs the real program in child processes; these tests call
 * runCli() directly with argv arrays, a temporary working directory (process.cwd
 * is stubbed) and captured stdout/stderr, so the CLI is covered by `test:coverage`.
 * fs failures that are hard to provoke for real (EACCES, failed rename) are injected
 * with spies on the shared `node:fs` module.
 */

import { describe, it, beforeEach, afterEach, vi } from 'vitest';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCli } from '../src/cli-run';
import * as crypto from '../src/crypto';
import { version } from '../package.json';

let dir: string;
let stdout: string;
let stderr: string;
const savedEnv = { OXOG_ENV_KEY: process.env.OXOG_ENV_KEY, NO_COLOR: process.env.NO_COLOR };
const savedTTY = { out: process.stdout.isTTY, err: process.stderr.isTTY };

function cli(...args: string[]): number {
  return runCli(args);
}

function write(name: string, content: string): void {
  fs.writeFileSync(path.join(dir, name), content);
}

function read(name: string): string {
  return fs.readFileSync(path.join(dir, name), 'utf8');
}

function errnoError(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code });
}

/** Makes fs[method] throw `error` for calls whose first argument ends with `suffix`. */
function failFor(method: 'readFileSync' | 'renameSync', suffix: string, error: Error): void {
  const original = fs[method] as (...args: unknown[]) => unknown;
  vi.spyOn(fs, method).mockImplementation((...args: unknown[]) => {
    if (String(args[0]).endsWith(suffix)) {
      throw error;
    }
    return original.apply(fs, args);
  });
}

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'env-lock-cli-run-')));
  vi.spyOn(process, 'cwd').mockReturnValue(dir);
  stdout = '';
  stderr = '';
  vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: string) => {
    stdout += chunk;
    return true;
  }) as never);
  vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: string) => {
    stderr += chunk;
    return true;
  }) as never);
  vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
    stdout += `${parts.join(' ')}\n`;
  });
  delete process.env.OXOG_ENV_KEY;
  delete process.env.NO_COLOR;
  process.stdout.isTTY = false;
  process.stderr.isTTY = false;
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  process.stdout.isTTY = savedTTY.out;
  process.stderr.isTTY = savedTTY.err;
});

describe('runCli - help, version, generate-key', () => {
  it('shows help without a command, for help/--help/-h, and with --help after a command', () => {
    for (const args of [[], ['help'], ['--help'], ['-h'], ['encrypt', '--help']]) {
      stdout = '';
      assert.strictEqual(cli(...args), 0, JSON.stringify(args));
      assert.match(stdout, /USAGE:/);
      assert.match(stdout, new RegExp(`@oxog/env-lock ${version.replace(/\./g, '\\.')}`));
    }
  });

  it('prints the version for version/--version/-v', () => {
    for (const args of [['version'], ['--version'], ['-v']]) {
      stdout = '';
      assert.strictEqual(cli(...args), 0);
      assert.strictEqual(stdout, `${version}\n`);
    }
  });

  it('generates a key with generate-key and genkey', () => {
    for (const command of ['generate-key', 'GENKEY']) {
      stdout = '';
      assert.strictEqual(cli(command), 0);
      assert.match(stdout, /^OXOG_ENV_KEY=[0-9a-f]{64}$/m);
    }
  });

  it('colors output only on a terminal without NO_COLOR', () => {
    process.stdout.isTTY = true;
    cli('generate-key');
    assert.match(stdout, /\x1b\[32m/);

    stdout = '';
    process.env.NO_COLOR = '1';
    cli('generate-key');
    assert.doesNotMatch(stdout, /\x1b\[/);
  });

  it('rejects unknown commands, options and extra arguments with exit 1', () => {
    assert.strictEqual(cli('frobnicate'), 1);
    assert.match(stderr, /Unknown command: frobnicate/);
    assert.match(stdout, /USAGE:/, 'help follows an unknown command');

    for (const [args, message] of [
      [['encrypt', '--bogus'], /Unknown option: --bogus/],
      [['encrypt', 'extra'], /Unexpected argument: extra/],
      [['encrypt', '--key'], /Option --key requires a value/],
      [['encrypt', '-k', '-f'], /Option -k requires a value/],
      [['encrypt', '--output='], /Option --output requires a value/],
    ] as const) {
      stderr = '';
      assert.strictEqual(cli(...args), 1, JSON.stringify(args));
      assert.match(stderr, message);
    }
  });
});

describe('runCli - encrypt', () => {
  it('encrypts .env with a new key, printed once, to .env.lock', () => {
    write('.env', 'A=1\n');
    assert.strictEqual(cli('encrypt'), 0);
    const key = /OXOG_ENV_KEY=([0-9a-f]{64})/.exec(stdout)?.[1];
    assert.ok(key);
    assert.strictEqual(crypto.decrypt(read('.env.lock'), key), 'A=1\n');
    assert.match(stdout, /Generated a new key/);
  });

  it('uses --key, --key=..., --key-file and OXOG_ENV_KEY without printing the key', () => {
    const key = crypto.generateKey();
    write('.env', 'A=1');
    write('key.txt', `${key}\n`);
    for (const args of [
      ['encrypt', '--key', key],
      ['encrypt', `--key=${key}`, '-f'],
      // --key-file is resolved against the real working directory, not the stubbed cwd
      ['encrypt', '--key-file', path.join(dir, 'key.txt')],
      ['encrypt'],
    ]) {
      process.env.OXOG_ENV_KEY = args.length === 1 ? key : '';
      stdout = '';
      assert.strictEqual(cli(...args), 0, JSON.stringify(args));
      assert.ok(!stdout.includes(key), 'key not echoed');
      assert.strictEqual(crypto.decrypt(read('.env.lock'), key), 'A=1');
    }
  });

  it('reads the key from a --key-file written by `generate-key > file` (was: Invalid key format)', () => {
    write('.env', 'A=1');
    assert.strictEqual(cli('generate-key'), 0);
    const key = /OXOG_ENV_KEY=([0-9a-f]{64})/.exec(stdout)![1]!;
    write('new.key', stdout);
    const other = crypto.generateKey();
    for (const [content, expected] of [
      [stdout, key],
      [`DB=x\r\nexport OXOG_ENV_KEY = ${other}\r\n`, other],
    ] as const) {
      write('new.key', content);
      assert.strictEqual(cli('encrypt', '--key-file', path.join(dir, 'new.key'), '--force'), 0);
      assert.strictEqual(crypto.decrypt(read('.env.lock'), expected), 'A=1');
    }
    // two different key lines are ambiguous
    write('new.key', `OXOG_ENV_KEY=${key}\nOXOG_ENV_KEY=${other}\n`);
    stderr = '';
    assert.strictEqual(cli('encrypt', '--key-file', path.join(dir, 'new.key'), '--force'), 1);
    assert.match(stderr, /Invalid key format/);
  });

  it('rejects an empty --key-file instead of generating a new key (was: new key, lock replaced)', () => {
    const key = crypto.generateKey();
    process.env.OXOG_ENV_KEY = key;
    write('.env', 'A=1');
    write('.env.lock', crypto.encrypt('OLD=1', key));
    write('empty.key', ' \n');
    for (const args of [
      ['encrypt', '--key-file', path.join(dir, 'empty.key'), '--force'],
      ['decrypt', '--key-file', path.join(dir, 'empty.key')],
    ]) {
      stderr = '';
      stdout = '';
      assert.strictEqual(cli(...args), 1, JSON.stringify(args));
      assert.match(stderr, /Key file is empty/);
      assert.doesNotMatch(stdout, /Generated a new key/);
    }
    assert.strictEqual(crypto.decrypt(read('.env.lock'), key), 'OLD=1');
  });

  it('reads and writes custom paths with -i/-o, including names that start with ".."', () => {
    const key = crypto.generateKey();
    fs.mkdirSync(path.join(dir, 'cfg'));
    write('..env', 'DOTS=1');
    write('cfg/..env', 'NESTED=1');
    assert.strictEqual(cli('encrypt', '-k', key, '-i', '..env', '-o', '..env.lock'), 0, stderr);
    assert.strictEqual(crypto.decrypt(read('..env.lock'), key), 'DOTS=1');
    assert.strictEqual(
      cli('encrypt', '-k', key, '--input=cfg/..env', '--output', 'cfg/..env.lock'),
      0,
      stderr
    );
    assert.strictEqual(cli('decrypt', '-k', key, '-i', 'cfg/..env.lock'), 0, stderr);
    assert.strictEqual(stdout.trim().split('\n').pop(), 'NESTED=1');
  });

  it('rejects parent-directory traversal and paths outside the working directory', () => {
    const key = crypto.generateKey();
    write('.env', 'A=1');
    for (const args of [
      ['encrypt', '-k', key, '-i', '../.env'],
      ['encrypt', '-k', key, '-i', 'sub/../../.env'],
      ['encrypt', '-k', key, '-o', '../out.lock'],
      ['decrypt', '-k', key, '-i', '..'],
    ]) {
      stderr = '';
      assert.strictEqual(cli(...args), 1, JSON.stringify(args));
      assert.match(stderr, /Path traversal detected/);
    }
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'env-lock-outside-'));
    try {
      stderr = '';
      assert.strictEqual(cli('encrypt', '-k', key, '-o', path.join(outside, 'x.lock')), 1);
      assert.match(stderr, /Path must be within current directory/);
      assert.deepStrictEqual(fs.readdirSync(outside), []);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it('reports a missing input, an input below a regular file and a directory input', () => {
    write('.env', 'A=1');
    assert.strictEqual(cli('encrypt', '-i', 'missing.env'), 1);
    assert.match(stderr, /File not found: missing.env/);

    stderr = '';
    assert.strictEqual(cli('encrypt', '-i', '.env/child'), 1);
    assert.match(stderr, /ENOTDIR/);

    stderr = '';
    assert.strictEqual(cli('encrypt', '-k', crypto.generateKey(), '-i', '.'), 1);
    assert.match(stderr, /Failed to read input file \(EISDIR\)/);
  });

  it('refuses to encrypt a file onto itself', () => {
    write('.env', 'A=1');
    assert.strictEqual(cli('encrypt', '-o', '.env', '--force'), 1);
    assert.match(stderr, /Input and output are the same file/);
    assert.strictEqual(read('.env'), 'A=1');
  });

  it('reports unreadable input files by error code only', () => {
    write('.env', 'SECRET=1');
    failFor('readFileSync', `${path.sep}.env`, errnoError('EACCES'));
    assert.strictEqual(cli('encrypt'), 1);
    assert.match(stderr, /Failed to read input file \(EACCES\)/);

    stderr = '';
    vi.mocked(fs.readFileSync).mockRestore();
    failFor('readFileSync', `${path.sep}.env`, new Error('no code'));
    assert.strictEqual(cli('encrypt'), 1);
    assert.match(stderr, /Failed to read input file \(UNKNOWN\)/);
  });

  it('warns about an empty input file but still encrypts it', () => {
    const key = crypto.generateKey();
    write('.env', '  \n');
    assert.strictEqual(cli('encrypt', '-k', key), 0);
    assert.match(stderr, /Input file is empty/);
    assert.strictEqual(crypto.decrypt(read('.env.lock'), key), '  \n');
  });

  it('rejects malformed keys and conflicting key sources', () => {
    write('.env', 'A=1');
    write('key.txt', crypto.generateKey());
    for (const [args, message] of [
      [['encrypt', '-k', 'abc'], /Invalid key format/],
      [
        ['encrypt', '-k', crypto.generateKey(), '--key-file', 'key.txt'],
        /either --key or --key-file/,
      ],
      [['encrypt', '--key-file', 'missing.txt'], /Failed to read key file \(ENOENT\)/],
    ] as const) {
      stderr = '';
      assert.strictEqual(cli(...args), 1, JSON.stringify(args));
      assert.match(stderr, message);
    }
    assert.ok(!fs.existsSync(path.join(dir, '.env.lock')));
  });

  it('protects an existing lock from being replaced under another key', () => {
    const key = crypto.generateKey();
    write('.env', 'A=1');
    write('.env.lock', crypto.encrypt('OLD=1', key));

    assert.strictEqual(cli('encrypt'), 1);
    assert.match(stderr, /already exists\. Encrypting with a newly generated key/);

    stderr = '';
    assert.strictEqual(cli('encrypt', '-k', crypto.generateKey()), 1);
    assert.match(stderr, /cannot be decrypted with this key/);
    assert.strictEqual(crypto.decrypt(read('.env.lock'), key), 'OLD=1');

    assert.strictEqual(cli('encrypt', '-k', key), 0, 'same key re-encrypts');
    assert.strictEqual(crypto.decrypt(read('.env.lock'), key), 'A=1');

    const rotated = crypto.generateKey();
    assert.strictEqual(cli('encrypt', '-k', rotated, '--force'), 0);
    assert.strictEqual(crypto.decrypt(read('.env.lock'), rotated), 'A=1');
  });

  it('refuses an output that exists but cannot be read, unless --force', () => {
    write('.env', 'A=1');
    fs.mkdirSync(path.join(dir, 'out.lock'));
    assert.strictEqual(cli('encrypt', '-o', 'out.lock'), 1);
    assert.match(stderr, /Output file exists but cannot be read \(EISDIR\)/);

    stderr = '';
    failFor('readFileSync', `${path.sep}x.lock`, new Error('no code'));
    write('x.lock', 'data');
    assert.strictEqual(cli('encrypt', '-o', 'x.lock'), 1);
    assert.match(stderr, /cannot be read \(UNKNOWN\)/);
  });

  it('reports encryption failures (input over the size limit)', () => {
    write('.env', 'a'.repeat(crypto.MAX_INPUT_SIZE + 1));
    assert.strictEqual(cli('encrypt', '-k', crypto.generateKey()), 1);
    assert.match(stderr, /Encryption failed: Input too large/);
  });

  it('writes atomically: a failed rename leaves the old lock and no temp file', () => {
    const key = crypto.generateKey();
    write('.env', 'A=2');
    write('.env.lock', crypto.encrypt('A=1', key));
    fs.chmodSync(path.join(dir, '.env.lock'), 0o640);
    failFor('renameSync', '.tmp', errnoError('EXDEV'));
    assert.strictEqual(cli('encrypt', '-k', key), 1);
    assert.match(stderr, /Failed to write output file \(EXDEV\)/);
    assert.strictEqual(crypto.decrypt(read('.env.lock'), key), 'A=1');
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['.env', '.env.lock']);

    vi.mocked(fs.renameSync).mockRestore();
    assert.strictEqual(cli('encrypt', '-k', key), 0);
    if (process.platform !== 'win32') {
      assert.strictEqual(fs.statSync(path.join(dir, '.env.lock')).mode & 0o777, 0o640, 'mode kept');
    }
  });

  it('reports a missing output directory, and an error without a code as UNKNOWN', () => {
    write('.env', 'A=1');
    assert.strictEqual(cli('encrypt', '-k', crypto.generateKey(), '-o', 'missing/out.lock'), 1);
    assert.match(stderr, /Failed to write output file \(ENOENT\)/);

    stderr = '';
    failFor('renameSync', '.tmp', new Error('no code'));
    assert.strictEqual(cli('encrypt', '-k', crypto.generateKey()), 1);
    assert.match(stderr, /Failed to write output file \(UNKNOWN\)/);
  });
});

describe('runCli - decrypt', () => {
  let key: string;

  beforeEach(() => {
    key = crypto.generateKey();
    write('.env.lock', crypto.encrypt('A=1', key));
  });

  it('prints the plaintext with exactly one trailing newline', () => {
    assert.strictEqual(cli('decrypt', '-k', key), 0);
    assert.strictEqual(stdout, 'A=1\n');

    write('nl.lock', crypto.encrypt('B=2\n', key));
    stdout = '';
    process.env.OXOG_ENV_KEY = key;
    assert.strictEqual(cli('decrypt', '-i', 'nl.lock'), 0);
    assert.strictEqual(stdout, 'B=2\n');
  });

  it('fails without a key, with a malformed key and with a wrong key (nothing on stdout)', () => {
    for (const [args, message] of [
      [['decrypt'], /Decryption key not provided/],
      [['decrypt', '-k', 'zz'], /Invalid key format/],
      [['decrypt', '-k', crypto.generateKey()], /Decryption failed: wrong key/],
    ] as const) {
      stderr = '';
      stdout = '';
      assert.strictEqual(cli(...args), 1, JSON.stringify(args));
      assert.match(stderr, message);
      assert.strictEqual(stdout, '');
    }
  });

  it('fails for missing, empty and unreadable lock files', () => {
    assert.strictEqual(cli('decrypt', '-k', key, '-i', 'missing.lock'), 1);
    assert.match(stderr, /File not found/);

    stderr = '';
    write('empty.lock', '\n');
    assert.strictEqual(cli('decrypt', '-k', key, '-i', 'empty.lock'), 1);
    assert.match(stderr, /Input file is empty/);

    stderr = '';
    failFor('readFileSync', '.env.lock', errnoError('EACCES'));
    assert.strictEqual(cli('decrypt', '-k', key), 1);
    assert.match(stderr, /Failed to read input file \(EACCES\)/);

    stderr = '';
    vi.mocked(fs.readFileSync).mockRestore();
    failFor('readFileSync', '.env.lock', new Error('no code'));
    assert.strictEqual(cli('decrypt', '-k', key), 1);
    assert.match(stderr, /Failed to read input file \(UNKNOWN\)/);
  });

  it('rethrows unexpected errors instead of turning them into an exit status', () => {
    vi.mocked(process.stdout.write).mockImplementation(() => {
      throw new TypeError('boom');
    });
    assert.throws(() => cli('decrypt', '-k', key), /boom/);
  });
});
