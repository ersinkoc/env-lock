// Runs against the installed npm archive (see scripts/check-package.mjs).
import assert from 'node:assert';
import envLock, {
  config,
  configAsync,
  decrypt,
  encrypt,
  generateKey,
  parse,
  stringify,
  ALGORITHM,
} from '@oxog/env-lock';

assert.strictEqual(typeof config, 'function');
assert.strictEqual(typeof configAsync, 'function');
assert.strictEqual(ALGORITHM, 'aes-256-gcm');
assert.strictEqual(parse, envLock.parse, 'named and default exports are the same instance');
const key = generateKey();
assert.strictEqual(decrypt(encrypt('A=1', key), key), 'A=1');
assert.deepStrictEqual(parse(stringify({ A: "'quoted'" })), { A: "'quoted'" });
console.log('ESM smoke ok');

// 1.x deep imports had a default export (module.exports) too
const { default: cryptoDefault } = await import('@oxog/env-lock/src/crypto');
const { default: parserDefault, parse: parseDeep } = await import('@oxog/env-lock/src/parser.js');
assert.strictEqual(cryptoDefault.decrypt, decrypt);
assert.strictEqual(parserDefault.parse, parseDeep);
assert.strictEqual(parseDeep, parse);
console.log('ESM deep-import smoke ok');
