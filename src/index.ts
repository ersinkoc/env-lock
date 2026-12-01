/**
 * @oxog/env-lock - Runtime Entry Point
 *
 * Provides the config() method to load and decrypt .env.lock files
 * at runtime, injecting environment variables into process.env
 *
 * @author Ersin Koc
 * @license MIT
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  encrypt,
  decrypt,
  generateKey,
  ALGORITHM,
  KEY_LENGTH,
  IV_LENGTH,
  AUTH_TAG_LENGTH,
  MAX_INPUT_SIZE
} from './crypto';
import { parse, stringify } from './parser';

// Dangerous environment variable keys that should never be set from .env files
// BUG-002 fix: Removed NODE_DEBUG, NODE_PATH (legitimate Node.js vars)
// and JavaScript keywords (eval, require, module, exports) which are harmless as env var names
const DANGEROUS_KEYS = new Set([
  '__proto__',          // Prototype pollution
  'constructor',        // Prototype pollution
  'prototype',          // Prototype pollution
  'NODE_OPTIONS',       // Can inject --require for arbitrary code execution
  'NODE_REPL_HISTORY'   // Can redirect REPL history to attacker-controlled file
]);

// Maximum allowed length for environment variable keys (prevent DoS)
const MAX_ENV_KEY_LENGTH = 256;

/**
 * Validates environment variable key name
 * @param key - Key to validate
 * @returns True if key is valid
 */
function isValidEnvKey(key: string): boolean {
  // Check key length first (prevent DoS via extremely long keys)
  if (!key || typeof key !== 'string' || key.length === 0 || key.length > MAX_ENV_KEY_LENGTH) {
    return false;
  }

  // Check if key is dangerous
  if (DANGEROUS_KEYS.has(key)) {
    return false;
  }

  // Validate key format: must start with letter or underscore,
  // followed by letters, numbers, or underscores
  const validKeyPattern = /^[A-Za-z_][A-Za-z0-9_]*$/;
  return validKeyPattern.test(key);
}

/** Options for {@link config} / {@link configAsync}. */
export interface ConfigOptions {
  /** Path to the .env.lock file. Default: `.env.lock` in `process.cwd()`. */
  path?: string;
  /** File encoding. Default: `'utf8'`. */
  encoding?: BufferEncoding;
  /** Overwrite variables that already exist in `process.env`. Default: `false`. */
  override?: boolean;
  /** Suppress warnings and errors. Default: `false`. */
  silent?: boolean;
}

/**
 * Core logic for processing decrypted .env content
 * BUG-003 fix: Extract common logic to eliminate duplication between config() and configAsync()
 * @param encryptedContent - The encrypted content to decrypt
 * @param encryptionKey - The encryption key
 * @param override - Whether to override existing variables
 * @param silent - Whether to suppress output
 * @returns Parsed environment variables
 */
function processEnvLock(encryptedContent: string, encryptionKey: string, override: boolean, silent: boolean): Record<string, string> {
  // Decrypt content
  let decryptedContent: string;
  try {
    decryptedContent = decrypt(encryptedContent, encryptionKey);
  } catch (error) {
    if (!silent) {
      console.error(
        '[env-lock] Error: Failed to decrypt .env.lock. ' +
        'Please verify that OXOG_ENV_KEY is correct.'
      );
      // Do not expose error details to prevent information disclosure
    }
    return {};
  }

  // Parse decrypted content
  const parsed = parse(decryptedContent);

  // Inject variables into process.env
  let injectedCount = 0;
  let skippedCount = 0;
  for (const [key, value] of Object.entries(parsed)) {
    // Validate key name for security
    if (!isValidEnvKey(key)) {
      if (!silent) {
        // Do not expose key name to prevent information disclosure
        console.warn('[env-lock] Warning: Skipping invalid or dangerous environment variable key');
      }
      skippedCount++;
      continue;
    }

    // Skip if key already exists and override is false
    if (!override && Object.prototype.hasOwnProperty.call(process.env, key)) {
      continue;
    }

    process.env[key] = value;
    injectedCount++;
  }

  if (!silent) {
    let message = `[env-lock] Successfully loaded ${injectedCount} environment variable(s) from .env.lock`;
    if (skippedCount > 0) {
      message += ` (${skippedCount} skipped due to invalid keys)`;
    }
    console.log(message);
  }

  return parsed;
}

/**
 * Loads and decrypts .env.lock file, injecting variables into process.env.
 * Never throws: returns `{}` when the key or file is missing or decryption
 * fails (an error is logged unless `silent`).
 *
 * Behavior:
 * 1. Checks if OXOG_ENV_KEY environment variable exists
 * 2. If missing, returns early (silent mode by default)
 * 3. Reads .env.lock file
 * 4. Decrypts content using OXOG_ENV_KEY
 * 5. Parses decrypted content
 * 6. Injects variables into process.env (doesn't override by default)
 *
 * @param options - Configuration options
 * @returns Object containing parsed environment variables (empty if failed)
 */
export function config(options: ConfigOptions = {}): Record<string, string> {
  // Default options
  const {
    path: envLockPath = path.resolve(process.cwd(), '.env.lock'),
    encoding = 'utf8',
    override = false,
    silent = false
  } = options;

  // Check if encryption key is available
  const encryptionKey = process.env.OXOG_ENV_KEY;

  if (!encryptionKey) {
    if (!silent) {
      console.warn(
        '[env-lock] Warning: OXOG_ENV_KEY environment variable is not set. ' +
        'Skipping .env.lock decryption.'
      );
    }
    return {};
  }

  try {
    // Read encrypted file (no TOCTOU check - atomic operation)
    const encryptedContent = fs.readFileSync(envLockPath, encoding).trim();

    if (!encryptedContent) {
      if (!silent) {
        console.warn('[env-lock] Warning: .env.lock file is empty.');
      }
      return {};
    }

    // BUG-003 fix: Use shared processing logic
    return processEnvLock(encryptedContent, encryptionKey, override, silent);
  } catch (error) {
    // Handle file not found error specifically
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      if (!silent) {
        console.warn(
          '[env-lock] Warning: .env.lock file not found. ' +
          'Skipping decryption.'
        );
      }
      return {};
    }

    if (!silent) {
      // Do not expose error details to prevent information disclosure
      console.error('[env-lock] Error: Failed to load .env.lock file');
    }
    return {};
  }
}

/**
 * Async version of config() - loads and decrypts .env.lock file asynchronously
 *
 * @param options - Configuration options
 * @returns Promise resolving to object containing parsed environment variables
 */
export async function configAsync(options: ConfigOptions = {}): Promise<Record<string, string>> {
  // Default options
  const {
    path: envLockPath = path.resolve(process.cwd(), '.env.lock'),
    encoding = 'utf8',
    override = false,
    silent = false
  } = options;

  // Check if encryption key is available
  const encryptionKey = process.env.OXOG_ENV_KEY;

  if (!encryptionKey) {
    if (!silent) {
      console.warn(
        '[env-lock] Warning: OXOG_ENV_KEY environment variable is not set. ' +
        'Skipping .env.lock decryption.'
      );
    }
    return {};
  }

  try {
    // Read encrypted file asynchronously (no TOCTOU check - atomic operation)
    const encryptedContent = (await fs.promises.readFile(envLockPath, encoding)).trim();

    if (!encryptedContent) {
      if (!silent) {
        console.warn('[env-lock] Warning: .env.lock file is empty.');
      }
      return {};
    }

    // BUG-003 fix: Use shared processing logic
    return processEnvLock(encryptedContent, encryptionKey, override, silent);
  } catch (error) {
    // Handle file not found error specifically
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      if (!silent) {
        console.warn(
          '[env-lock] Warning: .env.lock file not found. ' +
          'Skipping decryption.'
        );
      }
      return {};
    }

    if (!silent) {
      // Do not expose error details to prevent information disclosure
      console.error('[env-lock] Error: Failed to load .env.lock file');
    }
    return {};
  }
}

/**
 * Legacy dotenv-compatible method
 * Alias for config()
 */
export function load(options?: ConfigOptions): Record<string, string> {
  return config(options);
}

/**
 * Async version of load()
 * Alias for configAsync()
 */
export function loadAsync(options?: ConfigOptions): Promise<Record<string, string>> {
  return configAsync(options);
}

export { encrypt, decrypt, generateKey, parse, stringify, ALGORITHM, KEY_LENGTH, IV_LENGTH, AUTH_TAG_LENGTH, MAX_INPUT_SIZE };

/**
 * Every export as one object, so `import envLock from '@oxog/env-lock'` keeps
 * working as it did when the package was CommonJS.
 */
const envLock = {
  config,
  configAsync,
  load,
  loadAsync,
  encrypt,
  decrypt,
  generateKey,
  parse,
  stringify,
  ALGORITHM,
  KEY_LENGTH,
  IV_LENGTH,
  AUTH_TAG_LENGTH,
  MAX_INPUT_SIZE
} as const;

export default envLock;
