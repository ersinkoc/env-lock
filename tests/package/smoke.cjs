// Runs against the installed npm archive (see scripts/check-package.mjs).
'use strict';
const assert = require('node:assert');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const envLock = require('@oxog/env-lock');
const { version } = require('@oxog/env-lock/package.json');

// Round trip through the public API
const key = envLock.generateKey();
const lock = envLock.encrypt('SMOKE_A=1\nexport SMOKE_B="two" # comment', key);
assert.match(lock, /^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
assert.deepStrictEqual(envLock.parse(envLock.decrypt(lock, key)), { SMOKE_A: '1', SMOKE_B: 'two' });
assert.throws(
  () => envLock.decrypt(lock.slice(0, -1) + (lock.endsWith('0') ? '1' : '0'), key),
  /Decryption failed/
);

// config() loads a lock file into process.env
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-lock-smoke-'));
try {
  fs.writeFileSync(path.join(dir, '.env.lock'), lock);
  process.env.OXOG_ENV_KEY = key;
  envLock.config({ path: path.join(dir, '.env.lock'), silent: true });
  assert.strictEqual(process.env.SMOKE_B, 'two');

  // 1.0.0-style deep imports keep working
  assert.strictEqual(
    require('@oxog/env-lock/src/crypto').decrypt(lock, key),
    require('@oxog/env-lock/src/crypto.js').decrypt(lock, key)
  );
  assert.strictEqual(typeof require('@oxog/env-lock/src/parser').parse, 'function');
  // ...and share the main entry's function instances, as the 1.x CommonJS modules did
  assert.strictEqual(require('@oxog/env-lock/src/crypto').encrypt, envLock.encrypt);
  assert.strictEqual(require('@oxog/env-lock/src/parser.js').parse, envLock.parse);

  // Installed bin
  const bin = path.join(
    process.cwd(),
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'env-lock.cmd' : 'env-lock'
  );
  const opts = { encoding: 'utf8', cwd: dir, shell: process.platform === 'win32' };
  assert.strictEqual(execFileSync(bin, ['--version'], opts).trim(), version);
  assert.match(execFileSync(bin, ['--help'], opts), /USAGE/);
  fs.writeFileSync(path.join(dir, '.env'), 'CLI_SMOKE=ok');
  const env = { ...process.env, OXOG_ENV_KEY: key };
  assert.strictEqual(spawnSync(bin, ['encrypt', '--force'], { ...opts, env }).status, 0);
  assert.strictEqual(execFileSync(bin, ['decrypt'], { ...opts, env }), 'CLI_SMOKE=ok\n');
  const wrong = spawnSync(bin, ['decrypt', '--key', envLock.generateKey()], opts);
  assert.strictEqual(wrong.status, 1);
  assert.strictEqual(wrong.stdout, '');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('CJS smoke ok');
