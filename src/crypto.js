/**
 * @oxog/env-lock - Cryptography Module
 *
 * Provides AES-256-GCM encryption and decryption functionality
 * for securing environment variable files.
 *
 * Security model:
 * - Keys are 32 random bytes (256 bits) supplied as 64 hex characters. There is
 *   no password-based key derivation: keys are never derived from human-chosen
 *   passwords, so there is nothing to brute force short of the full key space.
 * - Every encryption uses a fresh random 96-bit IV.
 * - The 128-bit GCM authentication tag is verified on every decryption, so any
 *   modification of the IV, tag or ciphertext makes decrypt() throw.
 *
 * @author Ersin Koc
 * @license MIT
 */

const crypto = require('node:crypto');

/**
 * Zeroes a buffer holding key material or plaintext. This is best effort only:
 * JavaScript gives no guarantee that secrets are wiped from memory (the hex key
 * and the plaintext also live in immutable strings the GC may copy).
 * @param {Buffer | undefined} buffer
 */
function wipe(buffer) {
  if (buffer) {
    buffer.fill(0);
  }
}

// Constants
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // 12 bytes (96 bits) for GCM mode
const KEY_LENGTH = 32; // 32 bytes (256 bits) for AES-256
const AUTH_TAG_LENGTH = 16; // 16 bytes (128 bits) for GCM auth tag
const MAX_INPUT_SIZE = 10 * 1024 * 1024; // 10MB max input size for DoS prevention

/**
 * @deprecated Decryption is no longer rate limited (see clearRateLimit). Kept
 * for backwards compatibility of the export only.
 */
const RATE_LIMIT_WINDOW = 60000;
/**
 * @deprecated Decryption is no longer rate limited (see clearRateLimit). Kept
 * for backwards compatibility of the export only.
 */
const MAX_FAILED_ATTEMPTS = 10;

const KEY_PATTERN = /^[0-9a-fA-F]{64}$/;
const HEX_PATTERN = /^(?:[0-9a-fA-F]{2})*$/;
const DECRYPT_ERROR = 'Decryption failed: Invalid or corrupted data';

/**
 * Validates that a value is a valid non-empty string
 * @param {*} value - Value to validate
 * @param {boolean} allowEmpty - Whether to allow empty strings (default: false)
 * @returns {boolean} True if valid string
 */
function isValidString(value, allowEmpty = false) {
  if (typeof value !== 'string') {
    return false;
  }
  return allowEmpty || value.length > 0;
}

/**
 * Converts a hex key string into a key buffer, rejecting anything that is not
 * exactly 64 hex characters (surrounding whitespace, such as the trailing
 * newline of a key file or secret store, is ignored).
 * @param {string} keyHex
 * @returns {Buffer}
 */
function parseKey(keyHex) {
  const normalized = keyHex.trim();
  if (!KEY_PATTERN.test(normalized)) {
    throw new Error(
      `Key must be ${KEY_LENGTH} bytes (${KEY_LENGTH * 2} hex characters), ` +
      `got ${normalized.length} characters` +
      (/^[0-9a-fA-F]*$/.test(normalized) ? '' : ' including non-hex characters')
    );
  }
  return Buffer.from(normalized, 'hex');
}

/**
 * Strictly decodes a hex field of the lock format.
 * @param {string} hex
 * @returns {Buffer}
 */
function decodeHex(hex) {
  if (!HEX_PATTERN.test(hex)) {
    throw new Error(DECRYPT_ERROR);
  }
  return Buffer.from(hex, 'hex');
}

/**
 * Formerly cleared the per-key failed-attempt counter of the decryption rate
 * limiter.
 *
 * @deprecated The rate limiter was removed: it was keyed by the *guessed* key,
 * so brute force with a different key per attempt was never limited, while a
 * legitimate key was locked out after 10 failures. Brute force is not a
 * practical threat against a random 256-bit key, and an attacker holding a
 * committed .env.lock can run offline anyway. This function is now a no-op.
 * @param {string} [_keyHex]
 */
function clearRateLimit(_keyHex) {
  // no-op, kept for backwards compatibility
}

/**
 * Generates a cryptographically secure random encryption key
 * @returns {string} A 32-byte key encoded as hexadecimal string (64 characters)
 */
function generateKey() {
  return crypto.randomBytes(KEY_LENGTH).toString('hex');
}

/**
 * Encrypts plaintext using AES-256-GCM.
 *
 * @param {string} text - The plaintext to encrypt
 * @param {string} keyHex - The 32-byte encryption key as hex string (64 characters)
 * @returns {string} Encrypted data in format: IV:AUTH_TAG:ENCRYPTED_DATA (hex)
 * @throws {Error} If key is invalid or encryption fails
 */
function encrypt(text, keyHex) {
  if (!isValidString(text, true)) {
    throw new Error('Text to encrypt must be a string');
  }

  const textSize = Buffer.byteLength(text, 'utf8');
  if (textSize > MAX_INPUT_SIZE) {
    throw new Error(`Input too large: maximum size is ${MAX_INPUT_SIZE} bytes (${(MAX_INPUT_SIZE / 1024 / 1024).toFixed(1)}MB), got ${textSize} bytes`);
  }

  if (!isValidString(keyHex)) {
    throw new Error('Encryption key must be a non-empty string');
  }

  const keyBuffer = parseKey(keyHex);
  let iv;
  let authTag;

  try {
    // Fresh random IV for every encryption: never reuse an IV with the same key.
    iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, keyBuffer, iv, { authTagLength: AUTH_TAG_LENGTH });

    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    authTag = cipher.getAuthTag();

    // Same IV:AUTH_TAG:DATA format as 1.0.0, so every release can read it.
    return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted}`;
  } finally {
    wipe(keyBuffer);
    wipe(iv);
    wipe(authTag);
  }
}

/**
 * Decrypts ciphertext produced by encrypt().
 *
 * Accepts the IV:AUTH_TAG:DATA format and the `v1|timestamp|checksum|IV:AUTH_TAG:DATA`
 * envelope written by the unreleased 1.1.0 development builds. The v1 checksum
 * is an unkeyed SHA-256 and the timestamp is not authenticated; integrity
 * comes from the GCM authentication tag alone.
 *
 * @param {string} cipherText - Encrypted data
 * @param {string} keyHex - The 32-byte decryption key as hex string (64 characters)
 * @returns {string} The decrypted plaintext
 * @throws {Error} If decryption fails (wrong key, tampered data, or invalid format)
 */
function decrypt(cipherText, keyHex) {
  if (!isValidString(cipherText)) {
    throw new Error('Cipher text must be a non-empty string');
  }

  const cipherSize = Buffer.byteLength(cipherText, 'utf8');
  if (cipherSize > MAX_INPUT_SIZE * 2) { // Encrypted data is larger due to hex encoding
    throw new Error(`Input too large: maximum size is ${MAX_INPUT_SIZE * 2} bytes, got ${cipherSize} bytes`);
  }

  if (!isValidString(keyHex)) {
    throw new Error('Decryption key must be a non-empty string');
  }

  const keyBuffer = parseKey(keyHex);
  let iv, authTag, encryptedData;

  try {
    let encryptedPayload = cipherText.trim();

    if (encryptedPayload.startsWith('v1|')) {
      const metaParts = encryptedPayload.split('|');
      if (metaParts.length !== 4 || !/^\d+$/.test(metaParts[1])) {
        throw new Error(DECRYPT_ERROR);
      }
      const [, , expectedChecksum, payload] = metaParts;
      const actualChecksum = crypto.createHash('sha256').update(payload).digest('hex');
      if (actualChecksum !== expectedChecksum.toLowerCase()) {
        throw new Error(DECRYPT_ERROR);
      }
      encryptedPayload = payload;
    }

    const parts = encryptedPayload.split(':');
    if (parts.length !== 3) {
      throw new Error(DECRYPT_ERROR);
    }

    iv = decodeHex(parts[0]);
    authTag = decodeHex(parts[1]);
    encryptedData = decodeHex(parts[2]);

    if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
      throw new Error(DECRYPT_ERROR);
    }

    const decipher = crypto.createDecipheriv(ALGORITHM, keyBuffer, iv, { authTagLength: AUTH_TAG_LENGTH });
    decipher.setAuthTag(authTag);

    // final() throws when the authentication tag does not match (constant-time
    // comparison inside OpenSSL), so no unauthenticated plaintext is returned.
    const decrypted = Buffer.concat([decipher.update(encryptedData), decipher.final()]);
    const text = decrypted.toString('utf8');
    wipe(decrypted);
    return text;
  } catch {
    // Same message for every failure so callers cannot tell wrong key from
    // tampered data from malformed input.
    throw new Error(DECRYPT_ERROR);
  } finally {
    wipe(keyBuffer);
    wipe(iv);
    wipe(authTag);
    wipe(encryptedData);
  }
}

module.exports = {
  generateKey,
  encrypt,
  decrypt,
  clearRateLimit,
  // Export constants for testing/documentation purposes
  ALGORITHM,
  KEY_LENGTH,
  IV_LENGTH,
  AUTH_TAG_LENGTH,
  MAX_INPUT_SIZE,
  RATE_LIMIT_WINDOW,
  MAX_FAILED_ATTEMPTS
};
