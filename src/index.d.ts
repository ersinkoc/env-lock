/**
 * Type declarations for @oxog/env-lock (CommonJS module, also importable from ESM).
 */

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
 * Decrypts the .env.lock file with `OXOG_ENV_KEY` and injects its variables
 * into `process.env`. Never throws: returns `{}` when the key or file is
 * missing or decryption fails (an error is logged unless `silent`).
 */
export function config(options?: ConfigOptions): Record<string, string>;
/** Asynchronous version of {@link config}. */
export function configAsync(options?: ConfigOptions): Promise<Record<string, string>>;
/** Alias of {@link config}. */
export function load(options?: ConfigOptions): Record<string, string>;
/** Alias of {@link configAsync}. */
export function loadAsync(options?: ConfigOptions): Promise<Record<string, string>>;

/** Returns a new random 256-bit key as 64 hex characters. */
export function generateKey(): string;
/**
 * Encrypts text with AES-256-GCM and a random 96-bit IV.
 * @returns `IV:AUTH_TAG:CIPHERTEXT` in hex.
 * @throws If the key is not 64 hex characters or the text exceeds `MAX_INPUT_SIZE`.
 */
export function encrypt(text: string, keyHex: string): string;
/**
 * Decrypts the output of {@link encrypt}, verifying the authentication tag.
 * @throws `Decryption failed: Invalid or corrupted data` for a wrong key or modified data.
 */
export function decrypt(cipherText: string, keyHex: string): string;

/** Parses .env content into key/value pairs. */
export function parse(content: string): Record<string, string>;
/** Serializes key/value pairs into .env content. */
export function stringify(obj: Record<string, unknown>): string;

export const ALGORITHM: 'aes-256-gcm';
export const KEY_LENGTH: 32;
export const IV_LENGTH: 12;
export const AUTH_TAG_LENGTH: 16;
export const MAX_INPUT_SIZE: number;
