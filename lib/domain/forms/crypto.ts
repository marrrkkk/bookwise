import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Field-level encryption for sensitive intake answers (ADR-0012):
// AES-256-GCM with a fresh 12-byte IV per value. Stored format:
//   enc:v1:<iv base64url>:<auth-tag base64url>:<ciphertext base64url>
// The key comes from the server-only ENCRYPTION_KEY env var, read
// lazily inside each call (no env-module import from the domain; the
// lint config bans no process.env read in lib/domain). A missing or
// short key is a loud config error — never a plaintext fallback.
// Callers may pass an explicit 32-byte key (tests); production callers
// in lib/domain/forms/submissions.ts never do.

export const ENCRYPTED_PREFIX = 'enc:v1:';

const CONFIG_ERROR =
  'ENCRYPTION_KEY is not configured (expected 32 bytes, hex or base64)';

export function resolveEncryptionKey(): Buffer {
  const raw = process.env.ENCRYPTION_KEY?.trim() ?? '';
  if (raw) {
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
    for (const encoding of ['base64', 'base64url'] as const) {
      const decoded = Buffer.from(raw, encoding);
      if (decoded.length === 32) {
        return decoded;
      }
    }
  }
  throw new Error(CONFIG_ERROR);
}

function keyOrResolved(key?: Buffer): Buffer {
  if (!key) {
    return resolveEncryptionKey();
  }
  if (key.length !== 32) {
    throw new Error(CONFIG_ERROR);
  }
  return key;
}

export function encryptAnswer(plaintext: string, key?: Buffer): string {
  const resolved = keyOrResolved(key);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', resolved, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    'enc:v1',
    iv.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join(':');
}

export function decryptAnswer(value: string, key?: Buffer): string {
  const resolved = keyOrResolved(key);
  const segments = value.split(':');
  if (segments.length !== 5 || segments[0] !== 'enc' || segments[1] !== 'v1') {
    throw new Error('Encrypted value is malformed');
  }
  const iv = Buffer.from(segments[2] ?? '', 'base64url');
  const tag = Buffer.from(segments[3] ?? '', 'base64url');
  const ciphertext = Buffer.from(segments[4] ?? '', 'base64url');
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error('Encrypted value is malformed');
  }
  const decipher = createDecipheriv('aes-256-gcm', resolved, iv);
  decipher.setAuthTag(tag);
  // final() throws on tag mismatch (tamper / wrong key).
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString('utf8');
}

export function isEncryptedValue(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith(ENCRYPTED_PREFIX);
}
