// Consumer type fixture (CommonJS): the 1.x `require()` shapes, type-checked
// against the packed archive by scripts/check-package.mjs.
import envLock = require('@oxog/env-lock');
import cryptoModule = require('@oxog/env-lock/src/crypto.js');
import parserModule = require('@oxog/env-lock/src/parser');

const options: envLock.ConfigOptions = { silent: true };
const loaded: Record<string, string> = envLock.config(options);
const asyncLoaded: Promise<Record<string, string>> = envLock.configAsync();
const key: string = envLock.generateKey();
const plain: string = cryptoModule.decrypt(envLock.encrypt('A=1', key), key);
const parsed: Record<string, string> = parserModule.parse(plain);
const keyLength: 32 = envLock.KEY_LENGTH;

// @ts-expect-error -- decrypt() requires a key
envLock.decrypt('x');

void [loaded, asyncLoaded, parsed, keyLength];
