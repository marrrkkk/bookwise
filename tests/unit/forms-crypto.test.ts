// ADR-0012 field encryption (Phase 7 F3): AES-256-GCM roundtrip and
// failure modes with injected keys (no env needed), plus the env
// resolver contract. Node env only.
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  decryptAnswer,
  encryptAnswer,
  isEncryptedValue,
  resolveEncryptionKey,
} from '../../lib/domain/forms/crypto';

const KEY = randomBytes(32);
const OTHER_KEY = randomBytes(32);

const originalEnv = process.env.ENCRYPTION_KEY;

afterEach(() => {
  if (originalEnv === undefined) {
    delete process.env.ENCRYPTION_KEY;
  } else {
    process.env.ENCRYPTION_KEY = originalEnv;
  }
});

describe('encryptAnswer/decryptAnswer roundtrip (injected key)', () => {
  it('roundtrips plain text with the enc:v1 format', () => {
    const encrypted = encryptAnswer('peanut allergy', KEY);
    expect(encrypted.startsWith('enc:v1:')).toBe(true);
    expect(isEncryptedValue(encrypted)).toBe(true);
    expect(encrypted).not.toContain('peanut');
    expect(decryptAnswer(encrypted, KEY)).toBe('peanut allergy');
  });

  it('roundtrips unicode', () => {
    const plaintext = 'Allergies: café — naïve ünïcode ✓';
    expect(decryptAnswer(encryptAnswer(plaintext, KEY), KEY)).toBe(plaintext);
  });

  it('roundtrips the empty string', () => {
    const encrypted = encryptAnswer('', KEY);
    expect(isEncryptedValue(encrypted)).toBe(true);
    expect(decryptAnswer(encrypted, KEY)).toBe('');
  });

  it('uses a fresh IV per value (same plaintext encrypts differently)', () => {
    expect(encryptAnswer('same', KEY)).not.toBe(encryptAnswer('same', KEY));
  });

  it('wrong key throws', () => {
    const encrypted = encryptAnswer('secret', KEY);
    expect(() => decryptAnswer(encrypted, OTHER_KEY)).toThrow();
  });

  it('tampered ciphertext throws (GCM auth tag)', () => {
    const encrypted = encryptAnswer('secret', KEY);
    const segments = encrypted.split(':');
    const last = segments[4]!;
    // Flip the first ciphertext character to a different base64url char.
    segments[4] = `${last.startsWith('A') ? 'B' : 'A'}${last.slice(1)}`;
    expect(() => decryptAnswer(segments.join(':'), KEY)).toThrow();
  });

  it('malformed values throw instead of returning garbage', () => {
    expect(() => decryptAnswer('not-encrypted', KEY)).toThrow();
    expect(() => decryptAnswer('enc:v2:aa:bb:cc', KEY)).toThrow();
    expect(() => decryptAnswer('enc:v1:short:short:short', KEY)).toThrow();
  });

  it('isEncryptedValue accepts only enc:v1 strings', () => {
    expect(isEncryptedValue('enc:v1:x:y:z')).toBe(true);
    expect(isEncryptedValue('enc:v2:x:y:z')).toBe(false);
    expect(isEncryptedValue('plain')).toBe(false);
    expect(isEncryptedValue(42)).toBe(false);
    expect(isEncryptedValue(null)).toBe(false);
    expect(isEncryptedValue(undefined)).toBe(false);
  });

  it('explicit short key throws the config error', () => {
    expect(() => encryptAnswer('x', Buffer.alloc(16))).toThrow(
      'ENCRYPTION_KEY is not configured (expected 32 bytes, hex or base64)',
    );
  });
});

describe('resolveEncryptionKey (env)', () => {
  it('missing env throws the config error', () => {
    delete process.env.ENCRYPTION_KEY;
    expect(() => resolveEncryptionKey()).toThrow(
      'ENCRYPTION_KEY is not configured (expected 32 bytes, hex or base64)',
    );
  });

  it('short env value throws the config error', () => {
    process.env.ENCRYPTION_KEY = 'abcd1234';
    expect(() => resolveEncryptionKey()).toThrow(
      'ENCRYPTION_KEY is not configured (expected 32 bytes, hex or base64)',
    );
  });

  it('accepts a 64-hex key', () => {
    process.env.ENCRYPTION_KEY = KEY.toString('hex');
    expect(resolveEncryptionKey().equals(KEY)).toBe(true);
  });

  it('accepts a base64 key', () => {
    process.env.ENCRYPTION_KEY = KEY.toString('base64');
    expect(resolveEncryptionKey().equals(KEY)).toBe(true);
  });

  it('env-backed roundtrip with no explicit key', () => {
    process.env.ENCRYPTION_KEY = KEY.toString('hex');
    const encrypted = encryptAnswer('env secret');
    expect(decryptAnswer(encrypted)).toBe('env secret');
  });
});
