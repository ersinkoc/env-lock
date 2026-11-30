// Runs against the installed npm archive (see scripts/check-package.mjs).
import assert from 'node:assert';
import envLock, { config, configAsync, decrypt, encrypt, generateKey, parse, stringify, ALGORITHM } from '@oxog/env-lock';

assert.strictEqual(typeof config, 'function');
assert.strictEqual(typeof configAsync, 'function');
assert.strictEqual(ALGORITHM, 'aes-256-gcm');
assert.strictEqual(parse, envLock.parse, 'named and default exports are the same instance');
const key = generateKey();
assert.strictEqual(decrypt(encrypt('A=1', key), key), 'A=1');
assert.deepStrictEqual(parse(stringify({ A: "'quoted'" })), { A: "'quoted'" });
console.log('ESM smoke ok');
