// M5: absent supabase env takes the graceful unconfigured branch
// (null / "not configured"), while a present-but-invalid
// NEXT_PUBLIC_SUPABASE_URL throws a distinct factory-time error naming
// the variable and never echoing its value.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEYS = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
] as const;

const saved: Partial<Record<(typeof KEYS)[number], string | undefined>> = {};

beforeEach(() => {
  for (const key of KEYS) {
    saved[key] = process.env[key];
  }
});

afterEach(() => {
  vi.resetModules();
  for (const key of KEYS) {
    if (saved[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = saved[key];
    }
  }
});

async function loadConfig(
  vars: Partial<Record<(typeof KEYS)[number], string>>,
) {
  vi.resetModules();
  for (const key of KEYS) {
    const value = vars[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  return import('../../lib/auth/supabase/config');
}

describe('supabasePublicConfig (M5)', () => {
  it('returns null when supabase env is absent (graceful branch)', async () => {
    const config = await loadConfig({});
    expect(config.supabasePublicConfig()).toBeNull();
    expect(() => config.requireSupabasePublicConfig()).toThrow(
      /Supabase env not configured: NEXT_PUBLIC_SUPABASE_URL\/NEXT_PUBLIC_SUPABASE_ANON_KEY/,
    );
  });

  it('returns null when only one of url/key is present', async () => {
    const config = await loadConfig({
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
    });
    expect(config.supabasePublicConfig()).toBeNull();
  });

  it('throws a distinct error for a present-but-invalid URL, without echoing the value', async () => {
    const canary = 'canary-invalid-supabase-url';
    const config = await loadConfig({
      NEXT_PUBLIC_SUPABASE_URL: canary,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key-value',
    });
    let message = '';
    try {
      config.requireSupabasePublicConfig();
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('NEXT_PUBLIC_SUPABASE_URL');
    expect(message).not.toContain(canary);
    expect(message).not.toContain('not configured');
  });

  it('returns the config when both values are present and valid', async () => {
    const config = await loadConfig({
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key-value',
    });
    expect(config.requireSupabasePublicConfig()).toEqual({
      url: 'https://example.supabase.co',
      anonKey: 'anon-key-value',
    });
  });
});
