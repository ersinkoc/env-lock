/**
 * Comprehensive test suite for crypto.js
 * Tests all encryption/decryption functionality with edge cases
 */

import { describe, it } from 'vitest';
import assert from 'node:assert';
import * as crypto from '../src/crypto';
import nodeCrypto, { createHash } from 'node:crypto';

/** Inverts the first hex byte, so the value always changes (prefixing 'ff' did not when it already was ff). */
const flipFirstByte = (hex: string): string =>
  (Number.parseInt(hex.slice(0, 2), 16) ^ 0xff).toString(16).padStart(2, '0') + hex.slice(2);

// Wraps an IV:TAG:DATA string in the v1 envelope written by 1.1.0 dev builds.
function toV1(payload: string, timestamp = Date.now()): string {
  return `v1|${timestamp}|${createHash('sha256').update(payload).digest('hex')}|${payload}`;
}

describe('crypto.js - Key Generation', () => {
  it('should generate a 64-character hex key', () => {
    const key = crypto.generateKey();
    assert.strictEqual(key.length, 64);
    assert.match(key, /^[0-9a-f]{64}$/);
  });

  it('should generate unique keys', () => {
    const key1 = crypto.generateKey();
    const key2 = crypto.generateKey();
    assert.notStrictEqual(key1, key2);
  });

  it('should generate cryptographically random keys', () => {
    const keys = new Set();
    for (let i = 0; i < 100; i++) {
      keys.add(crypto.generateKey());
    }
    assert.strictEqual(keys.size, 100);
  });
});

describe('crypto.js - Encryption', () => {
  const validKey = crypto.generateKey();

  it('should encrypt plaintext successfully', () => {
    const plaintext = 'Hello World';
    const encrypted = crypto.encrypt(plaintext, validKey);
    assert.ok(encrypted);
    assert.notStrictEqual(encrypted, plaintext);
  });

  it('should return encrypted data in the IV:TAG:DATA format readable by 1.0.0', () => {
    const encrypted = crypto.encrypt('Test data', validKey);

    // Not wrapped in the unauthenticated v1|timestamp|checksum| envelope
    assert.ok(!encrypted.startsWith('v1|'));
    const parts = encrypted.split(':');
    assert.strictEqual(parts.length, 3); // IV:TAG:DATA
    assert.match(parts[0]!, /^[0-9a-f]{24}$/); // 12-byte IV
    assert.match(parts[1]!, /^[0-9a-f]{32}$/); // 16-byte tag
    assert.match(parts[2]!, /^[0-9a-f]+$/);
  });

  it('should generate different IVs for same plaintext', () => {
    const plaintext = 'Same text';
    const encrypted1 = crypto.encrypt(plaintext, validKey);
    const encrypted2 = crypto.encrypt(plaintext, validKey);
    assert.notStrictEqual(encrypted1, encrypted2);
  });

  it('should encrypt empty string', () => {
    const encrypted = crypto.encrypt('', validKey);
    assert.ok(encrypted);
    const parts = encrypted.split(':');
    assert.strictEqual(parts.length, 3);
  });

  it('should encrypt multiline text', () => {
    const plaintext = 'Line 1\nLine 2\nLine 3';
    const encrypted = crypto.encrypt(plaintext, validKey);
    assert.ok(encrypted);
  });

  it('should encrypt special characters', () => {
    const plaintext = '!@#$%^&*(){}[]|\\:";\'<>?,./`~';
    const encrypted = crypto.encrypt(plaintext, validKey);
    assert.ok(encrypted);
  });

  it('should encrypt unicode characters', () => {
    const plaintext = 'こんにちは 世界 🌍 مرحبا العالم';
    const encrypted = crypto.encrypt(plaintext, validKey);
    assert.ok(encrypted);
  });

  it('should encrypt large text', () => {
    const plaintext = 'A'.repeat(10000);
    const encrypted = crypto.encrypt(plaintext, validKey);
    assert.ok(encrypted);
  });

  it('should throw error for invalid key length', () => {
    const plaintext = 'Test';
    const shortKey = '123456';
    assert.throws(() => crypto.encrypt(plaintext, shortKey), /Key must be 32 bytes/);
  });

  it('should throw error for non-hex key', () => {
    const plaintext = 'Test';
    const invalidKey = 'z'.repeat(64);
    assert.throws(() => crypto.encrypt(plaintext, invalidKey));
  });

  it('should throw error for null text', () => {
    assert.throws(() => crypto.encrypt(null as any, validKey), /Text to encrypt must be a string/);
  });

  it('should throw error for undefined text', () => {
    assert.throws(
      () => crypto.encrypt(undefined as any, validKey),
      /Text to encrypt must be a string/
    );
  });

  it('should throw error for non-string text', () => {
    assert.throws(
      // @ts-expect-error -- runtime validation of a non-string argument
      () => crypto.encrypt(123, validKey),
      /Text to encrypt must be a string/
    );
  });

  it('should throw error for null key', () => {
    assert.throws(
      () => crypto.encrypt('test', null as any),
      /Encryption key must be a non-empty string/
    );
  });

  it('should throw error for undefined key', () => {
    assert.throws(
      () => crypto.encrypt('test', undefined as any),
      /Encryption key must be a non-empty string/
    );
  });
});

describe('crypto.js - Decryption', () => {
  const validKey = crypto.generateKey();
  const plaintext = 'Test message for decryption';
  const encrypted = crypto.encrypt(plaintext, validKey);

  it('should decrypt encrypted data successfully', () => {
    const decrypted = crypto.decrypt(encrypted, validKey);
    assert.strictEqual(decrypted, plaintext);
  });

  it('should decrypt empty string', () => {
    const emptyEncrypted = crypto.encrypt('', validKey);
    const decrypted = crypto.decrypt(emptyEncrypted, validKey);
    assert.strictEqual(decrypted, '');
  });

  it('should decrypt multiline text', () => {
    const multiline = 'Line 1\nLine 2\nLine 3';
    const encrypted = crypto.encrypt(multiline, validKey);
    const decrypted = crypto.decrypt(encrypted, validKey);
    assert.strictEqual(decrypted, multiline);
  });

  it('should decrypt special characters', () => {
    const special = '!@#$%^&*(){}[]|\\:";\'<>?,./`~';
    const encrypted = crypto.encrypt(special, validKey);
    const decrypted = crypto.decrypt(encrypted, validKey);
    assert.strictEqual(decrypted, special);
  });

  it('should decrypt unicode characters', () => {
    const unicode = 'こんにちは 世界 🌍 مرحبا العالم';
    const encrypted = crypto.encrypt(unicode, validKey);
    const decrypted = crypto.decrypt(encrypted, validKey);
    assert.strictEqual(decrypted, unicode);
  });

  it('should decrypt large text', () => {
    const large = 'A'.repeat(10000);
    const encrypted = crypto.encrypt(large, validKey);
    const decrypted = crypto.decrypt(encrypted, validKey);
    assert.strictEqual(decrypted, large);
  });

  it('should throw error for wrong key', () => {
    const wrongKey = crypto.generateKey();
    assert.throws(
      () => crypto.decrypt(encrypted, wrongKey),
      /Decryption failed: Invalid or corrupted data/
    );
  });

  it('should throw error for tampered data', () => {
    const parts = encrypted.split(':');
    parts[2] = flipFirstByte(parts[2]!); // Tamper with encrypted data
    const tampered = parts.join(':');
    assert.throws(() => crypto.decrypt(tampered, validKey), /Decryption failed/);
  });

  it('should throw error for tampered auth tag', () => {
    const parts = encrypted.split(':');
    parts[1] = flipFirstByte(parts[1]!); // Tamper with auth tag
    const tampered = parts.join(':');
    assert.throws(() => crypto.decrypt(tampered, validKey), /Decryption failed/);
  });

  it('should throw error for tampered IV', () => {
    const parts = encrypted.split(':');
    parts[0] = flipFirstByte(parts[0]!); // Tamper with IV
    const tampered = parts.join(':');
    assert.throws(() => crypto.decrypt(tampered, validKey), /Decryption failed/);
  });

  it('should throw error for invalid format (missing parts)', () => {
    assert.throws(
      () => crypto.decrypt('invalid:format', validKey),
      /Decryption failed: Invalid or corrupted data/
    );
  });

  it('should throw error for invalid format (too many parts)', () => {
    assert.throws(
      () => crypto.decrypt('a:b:c:d:e', validKey),
      /Decryption failed: Invalid or corrupted data/
    );
  });

  it('should throw error for empty cipher text', () => {
    assert.throws(() => crypto.decrypt('', validKey), /Cipher text must be a non-empty string/);
  });

  it('should throw error for null cipher text', () => {
    assert.throws(
      () => crypto.decrypt(null as any, validKey),
      /Cipher text must be a non-empty string/
    );
  });

  it('should throw error for undefined cipher text', () => {
    assert.throws(
      () => crypto.decrypt(undefined as any, validKey),
      /Cipher text must be a non-empty string/
    );
  });

  it('should throw error for invalid key length', () => {
    assert.throws(() => crypto.decrypt(encrypted, '123'), /Key must be 32 bytes/);
  });

  it('should throw error for null key', () => {
    assert.throws(
      () => crypto.decrypt(encrypted, null as any),
      /Decryption key must be a non-empty string/
    );
  });

  it('should throw error for invalid IV length', () => {
    const parts = encrypted.split(':');
    parts[0] = 'ff'; // Invalid IV
    const invalid = parts.join(':');
    assert.throws(
      () => crypto.decrypt(invalid, validKey),
      /Decryption failed: Invalid or corrupted data/
    );
  });

  it('should throw error for invalid auth tag length', () => {
    const parts = encrypted.split(':');
    parts[1] = 'ff'; // Invalid auth tag
    const invalid = parts.join(':');
    assert.throws(() => crypto.decrypt(invalid, validKey), /Decryption failed/);
  });
});

describe('crypto.js - Backward Compatibility', () => {
  const validKey = crypto.generateKey();
  const plaintext = 'Legacy format test';

  it('should decrypt legacy format (without v1 metadata)', () => {
    // Create a legacy format encrypted string by manually constructing it
    const keyBuffer = Buffer.from(validKey, 'hex');
    const iv = nodeCrypto.randomBytes(12);
    const cipher = nodeCrypto.createCipheriv('aes-256-gcm', keyBuffer, iv);
    let encrypted = cipher.update(plaintext, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const authTag = cipher.getAuthTag();

    // Legacy format: IV:AUTH_TAG:ENCRYPTED_DATA (no v1| prefix)
    const legacyFormat = `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted}`;

    // Should be able to decrypt legacy format
    const decrypted = crypto.decrypt(legacyFormat, validKey);
    assert.strictEqual(decrypted, plaintext);
  });

  it('should decrypt v1 format (with metadata) written by 1.1.0 development builds', () => {
    const encrypted = toV1(crypto.encrypt(plaintext, validKey));
    assert.ok(encrypted.startsWith('v1|'));

    // Should be able to decrypt v1 format
    const decrypted = crypto.decrypt(encrypted, validKey);
    assert.strictEqual(decrypted, plaintext);
  });

  it('should maintain backward compatibility for old .env.lock files', () => {
    // Simulate an old .env.lock file content
    const oldContent = 'DATABASE_URL=postgresql://localhost/test\nAPI_KEY=old_key_123';

    // Create legacy format encryption
    const keyBuffer = Buffer.from(validKey, 'hex');
    const iv = nodeCrypto.randomBytes(12);
    const cipher = nodeCrypto.createCipheriv('aes-256-gcm', keyBuffer, iv);
    let encrypted = cipher.update(oldContent, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const authTag = cipher.getAuthTag();
    const legacyEncrypted = `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted}`;

    // Should decrypt successfully
    const decrypted = crypto.decrypt(legacyEncrypted, validKey);
    assert.strictEqual(decrypted, oldContent);
  });

  it('should reject corrupted v1 format (invalid checksum)', () => {
    const encrypted = toV1(crypto.encrypt(plaintext, validKey));

    // Tamper with checksum (second field in v1|timestamp|checksum|payload)
    const parts = encrypted.split('|');
    parts[2] = 'aaaa' + parts[2]!.substring(4); // Corrupt checksum
    const corrupted = parts.join('|');

    assert.throws(
      () => crypto.decrypt(corrupted, validKey),
      /Decryption failed: Invalid or corrupted data/
    );
  });
});

describe('crypto.js - Encrypt/Decrypt Round Trip', () => {
  it('should maintain data integrity through multiple encrypt/decrypt cycles', () => {
    const key = crypto.generateKey();
    const original = 'Test data for round trip';

    let current = original;
    for (let i = 0; i < 10; i++) {
      const encrypted = crypto.encrypt(current, key);
      current = crypto.decrypt(encrypted, key);
    }

    assert.strictEqual(current, original);
  });

  it('should work with different keys for same plaintext', () => {
    const plaintext = 'Same plaintext';
    const key1 = crypto.generateKey();
    const key2 = crypto.generateKey();

    const encrypted1 = crypto.encrypt(plaintext, key1);
    const encrypted2 = crypto.encrypt(plaintext, key2);

    assert.notStrictEqual(encrypted1, encrypted2);
    assert.strictEqual(crypto.decrypt(encrypted1, key1), plaintext);
    assert.strictEqual(crypto.decrypt(encrypted2, key2), plaintext);
  });
});

describe('crypto.js - Input Size Validation', () => {
  const validKey = crypto.generateKey();

  it('should reject encryption input larger than 10MB', () => {
    // Create a string larger than 10MB (10 * 1024 * 1024 bytes)
    const largeInput = 'a'.repeat(10 * 1024 * 1024 + 1);
    assert.throws(() => crypto.encrypt(largeInput, validKey), /Input too large/);
  });

  it('should successfully encrypt input exactly at 10MB limit', () => {
    // Create a string exactly 10MB
    const maxInput = 'a'.repeat(10 * 1024 * 1024);
    const encrypted = crypto.encrypt(maxInput, validKey);
    assert.ok(encrypted);
    assert.strictEqual(typeof encrypted, 'string');
  });

  it('should decrypt what it encrypted at the 10MB limit', () => {
    const maxInput = 'a'.repeat(10 * 1024 * 1024);
    assert.strictEqual(crypto.decrypt(crypto.encrypt(maxInput, validKey), validKey), maxInput);
    const nearLimit = 'a'.repeat(10 * 1024 * 1024 - 10);
    assert.strictEqual(crypto.decrypt(crypto.encrypt(nearLimit, validKey), validKey), nearLimit);
  });

  it('should successfully encrypt small input', () => {
    const smallInput = 'small text';
    const encrypted = crypto.encrypt(smallInput, validKey);
    assert.ok(encrypted);
    const decrypted = crypto.decrypt(encrypted, validKey);
    assert.strictEqual(decrypted, smallInput);
  });
});

describe('crypto.js - Constants', () => {
  it('should export correct algorithm', () => {
    assert.strictEqual(crypto.ALGORITHM, 'aes-256-gcm');
  });

  it('should export correct key length', () => {
    assert.strictEqual(crypto.KEY_LENGTH, 32);
  });

  it('should export correct IV length', () => {
    assert.strictEqual(crypto.IV_LENGTH, 12);
  });

  it('should export correct auth tag length', () => {
    assert.strictEqual(crypto.AUTH_TAG_LENGTH, 16);
  });
});

describe('crypto.js - No key-locking "rate limiter"', () => {
  it('does not lock the correct key out after failed decryptions', () => {
    // Regression: the 1.1.0 limiter was keyed by the guessed key, so it never
    // slowed brute force (a new key per guess) but locked the real key out
    // for a minute after 10 corrupted inputs.
    const validKey = crypto.generateKey();
    const encrypted = crypto.encrypt('test data', validKey);
    const corrupted = encrypted.slice(0, -2) + (encrypted.endsWith('00') ? '11' : '00');
    for (let i = 0; i < 25; i++) {
      assert.throws(
        () => crypto.decrypt(corrupted, validKey),
        /Decryption failed: Invalid or corrupted data/
      );
    }
    assert.strictEqual(crypto.decrypt(encrypted, validKey), 'test data');
  });

  it('keeps clearRateLimit and the constants as deprecated no-ops', () => {
    assert.strictEqual(typeof crypto.clearRateLimit, 'function');
    assert.strictEqual(crypto.clearRateLimit(crypto.generateKey()), undefined);
    assert.strictEqual(crypto.RATE_LIMIT_WINDOW, 60000);
    assert.strictEqual(crypto.MAX_FAILED_ATTEMPTS, 10);
  });
});

describe('crypto.js - Cryptographic properties', () => {
  const key = crypto.generateKey();

  it('is real AES-256-GCM: the output decrypts with node:crypto directly', () => {
    const [ivHex, tagHex, dataHex] = crypto.encrypt('A=1', key).split(':') as [
      string,
      string,
      string,
    ];
    const decipher = nodeCrypto.createDecipheriv(
      'aes-256-gcm',
      Buffer.from(key, 'hex'),
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const out = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]).toString('utf8');
    assert.strictEqual(out, 'A=1');
  });

  it('does not leak plaintext structure (ciphertext is not plaintext XOR a fixed stream)', () => {
    const a = crypto.encrypt('A'.repeat(32), key).split(':');
    const b = crypto.encrypt('A'.repeat(32), key).split(':');
    assert.notStrictEqual(a[0], b[0], 'IV must be random per encryption');
    assert.notStrictEqual(a[2], b[2], 'same plaintext must not produce the same ciphertext');
    assert.ok(!/(.{8})\1\1/.test(a[2]!), 'repeated plaintext blocks must not repeat in ciphertext');
  });

  it('uses a fresh IV for every one of 2000 encryptions', () => {
    const ivs = new Set();
    for (let i = 0; i < 2000; i++) ivs.add(crypto.encrypt('x', key).split(':')[0]);
    assert.strictEqual(ivs.size, 2000);
  });

  it('rejects every single-character modification of the IV, tag and ciphertext', () => {
    const encrypted = crypto.encrypt('SECRET=value', key);
    for (let i = 0; i < encrypted.length; i++) {
      if (encrypted[i] === ':') continue;
      const replacement = encrypted[i] === '0' ? '1' : '0';
      const tampered = encrypted.slice(0, i) + replacement + encrypted.slice(i + 1);
      assert.throws(
        () => crypto.decrypt(tampered, key),
        /Decryption failed: Invalid or corrupted data/,
        `position ${i}`
      );
    }
  });

  it('rejects truncated tags, truncated ciphertext, appended data and non-hex garbage', () => {
    const [iv, tag, data] = crypto.encrypt('SECRET=value', key).split(':') as [
      string,
      string,
      string,
    ];
    const variants = [
      `${iv}:${tag.slice(0, 24)}:${data}`, // 12-byte tag (GCM tag truncation)
      `${iv}:${tag.slice(0, 8)}:${data}`, // 4-byte tag
      `${iv}:${tag}:${data.slice(0, -2)}`,
      `${iv}:${tag}:${data}00`,
      `${iv}:${tag}:${data}zz`, // was silently ignored by Buffer.from(hex)
      `${iv}zz:${tag}:${data}`,
      `${iv}:${tag}:${data}0`, // odd-length hex
      `${iv}:${tag}:`,
      `${iv}:${tag}`,
    ];
    for (const v of variants) {
      assert.throws(
        () => crypto.decrypt(v, key),
        /Decryption failed: Invalid or corrupted data/,
        v
      );
    }
  });

  it('rejects a v1 envelope whose payload was swapped even with a recomputed checksum', () => {
    const other = crypto.encrypt('SECRET=other', crypto.generateKey());
    assert.throws(() => crypto.decrypt(toV1(other), key), /Decryption failed/);
  });

  it('accepts surrounding whitespace in the key (key files, secret stores)', () => {
    const encrypted = crypto.encrypt('A=1', `  ${key}\n`);
    assert.strictEqual(crypto.decrypt(encrypted, `${key.toUpperCase()}\r\n`), 'A=1');
  });

  it('rejects keys with trailing non-hex characters instead of silently truncating them', () => {
    // Regression: Buffer.from(hex) stops at the first non-hex character, so
    // `${key}-garbage` used to be accepted as the same key.
    const encrypted = crypto.encrypt('A=1', key);
    assert.throws(
      () => crypto.decrypt(encrypted, `${key}-not-hex-garbage`),
      /Key must be 32 bytes/
    );
    assert.throws(() => crypto.encrypt('A=1', `${key}zz`), /Key must be 32 bytes/);
    assert.throws(() => crypto.encrypt('A=1', `${key.slice(0, 63)}g`), /non-hex/);
    assert.throws(() => crypto.encrypt('A=1', `${key}a`), /Key must be 32 bytes/); // odd length
  });
});
