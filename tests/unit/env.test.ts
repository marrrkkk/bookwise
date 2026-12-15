// G5 env contract: empty means unset (defaults/undefined), invalid
// values name the field but never leak the value, getPublicEnv exposes
// exactly the two NEXT_PUBLIC keys, and the server getters refuse to
// run in a browser-like global. Each load uses a fresh module instance
// (vi.resetModules) because env getters cache their parse.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEYS = [
  'DATABASE_URL',
  'DATABASE_URL_DIRECT',
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'APP_URL',
] as const;

const saved: Partial<Record<(typeof KEYS)[number], string | undefined>> = {};

beforeEach(() => {
  for (const key of KEYS) {
    saved[key] = process.env[key];
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  for (const key of KEYS) {
    if (saved[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = saved[key];
    }
  }
});

async function loadEnv(vars: Partial<Record<(typeof KEYS)[number], string>>) {
  vi.resetModules();
  for (const key of KEYS) {
    const value = vars[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  return import('../../lib/config/env');
}

describe('env normalization', () => {
  it('maps empty strings to defaults and undefined supabase keys', async () => {
    const env = await loadEnv({
      DATABASE_URL: '',
      DATABASE_URL_DIRECT: '',
      NEXT_PUBLIC_SUPABASE_URL: '',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      APP_URL: '',
    });
    const server = env.getServerEnv();
    expect(server.DATABASE_URL).toBe(
      'postgres://bookwise_app@127.0.0.1:5432/bookwise',
    );
    expect(server.DATABASE_URL_DIRECT).toBe(server.DATABASE_URL);
    expect(server.APP_URL).toBe('http://localhost:3000');
    expect(server.NEXT_PUBLIC_SUPABASE_URL).toBeUndefined();
    expect(server.NEXT_PUBLIC_SUPABASE_ANON_KEY).toBeUndefined();
    expect(server.SUPABASE_SERVICE_ROLE_KEY).toBeUndefined();
  });

  it('accepts a valid custom DATABASE_URL', async () => {
    const env = await loadEnv({
      DATABASE_URL: 'postgres://bookwise_app@127.0.0.1:5432/bookwise_test',
    });
    expect(env.getServerEnv().DATABASE_URL).toContain('bookwise_test');
  });
});

describe('env error messages', () => {
  it('names DATABASE_URL but never echoes its (canary) value', async () => {
    const canary = 'canary-not-a-valid-url';
    const env = await loadEnv({ DATABASE_URL: canary });
    let message = '';
    try {
      env.getServerEnv();
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('DATABASE_URL');
    expect(message).not.toContain(canary);
  });

  it('names DATABASE_URL_DIRECT but never echoes its value (M5 URL validation)', async () => {
    const canary = 'canary-direct-not-a-url';
    const env = await loadEnv({ DATABASE_URL_DIRECT: canary });
    let message = '';
    try {
      env.getServerEnv();
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('DATABASE_URL_DIRECT');
    expect(message).not.toContain(canary);
  });

  it('names NEXT_PUBLIC_SUPABASE_URL but never echoes its value', async () => {
    const canary = 'canary-supabase-url-value';
    const env = await loadEnv({ NEXT_PUBLIC_SUPABASE_URL: canary });
    let message = '';
    try {
      env.getPublicEnv();
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('NEXT_PUBLIC_SUPABASE_URL');
    expect(message).not.toContain(canary);
  });
});

describe('getPublicEnv', () => {
  it('returns exactly the two NEXT_PUBLIC keys even when server keys exist', async () => {
    const env = await loadEnv({
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key-value',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-canary-value',
      DATABASE_URL: 'postgres://bookwise_app@127.0.0.1:5432/bookwise',
    });
    const pub = env.getPublicEnv();
    expect(pub.NEXT_PUBLIC_SUPABASE_URL).toBe('https://example.supabase.co');
    expect(pub.NEXT_PUBLIC_SUPABASE_ANON_KEY).toBe('anon-key-value');
    expect(pub).not.toHaveProperty('SUPABASE_SERVICE_ROLE_KEY');
    expect(pub).not.toHaveProperty('DATABASE_URL');
    expect(JSON.stringify(pub)).not.toContain('service-role-canary-value');
  });
});

describe('server-side guard', () => {
  it('throws when a window global exists (browser context)', async () => {
    vi.stubGlobal('window', {});
    const env = await loadEnv({});
    expect(() => env.getServerEnv()).toThrow(/browser/);
  });
});
