// Compile-only check (npm run typecheck): README examples against src/index.d.ts.
import envLock = require('../../src/index');
import { config, configAsync, encrypt, decrypt, generateKey, parse, stringify, type ConfigOptions } from '../../src/index';

interface AppEnv {
  PORT: string;
  DEBUG: boolean;
}

const options: ConfigOptions = { path: '.env.production.lock', override: false, silent: true, encoding: 'utf8' };
const loaded: Record<string, string> = config(options);
const viaDefault: Record<string, string> = envLock.load();
const asyncLoaded: Promise<Record<string, string>> = configAsync();
void envLock.loadAsync({ silent: true });

const key: string = generateKey();
const lock: string = encrypt('SECRET_KEY=my-secret-value', key);
const plain: string = decrypt(lock, key);
const parsed: Record<string, string> = parse('KEY=value\nOTHER_KEY=other value');
const appEnv: AppEnv = { PORT: '3000', DEBUG: true };
const content: string = stringify(appEnv as unknown as Record<string, unknown>) + stringify({ KEY: 'value', N: 1 });
const algorithm: 'aes-256-gcm' = envLock.ALGORITHM;

// @ts-expect-error -- encrypt() requires a key
encrypt('x');
// @ts-expect-error -- unknown config option
config({ pathh: 'x' });

export { loaded, viaDefault, asyncLoaded, plain, parsed, content, algorithm };
