import { describe, expect, it } from 'vitest';
import type { SupabaseAuthPort } from '../../lib/auth/supabase/auth-port';
import {
  disableTotp,
  enrollTotp,
  listTotpFactors,
  verifyTotp,
} from '../../lib/domain/tenancy/auth';

// Domain 2FA flows over a fake port (no hosted Supabase): enroll
// returns secret+URI once, verify forwards code+factorId and maps
// provider errors to one honest sentence, disable forwards the id.

function makeFakePort(
  opts: { verifyError?: string; enrollError?: string } = {},
) {
  const calls = {
    enroll: 0,
    verify: [] as Array<{ factorId: string; code: string }>,
    list: 0,
    disable: [] as string[],
  };
  const port = {
    async mfaEnroll() {
      calls.enroll += 1;
      if (opts.enrollError) {
        return { data: null, error: opts.enrollError };
      }
      return {
        data: {
          factorId: 'factor-1',
          secret: 'JBSWY3DPEHPK3PXP',
          uri: 'otpauth://totp/Bookwise:user@example.test?secret=JBSWY3DPEHPK3PXP',
        },
        error: null,
      };
    },
    async mfaVerify(factorId: string, code: string) {
      calls.verify.push({ factorId, code });
      return { data: null, error: opts.verifyError ?? null };
    },
    async mfaListFactors() {
      calls.list += 1;
      return {
        data: [{ id: 'factor-1', status: 'verified', friendlyName: null }],
        error: null,
      };
    },
    async mfaDisable(factorId: string) {
      calls.disable.push(factorId);
      return { data: null, error: null };
    },
  } as unknown as SupabaseAuthPort;
  return { port, calls };
}

describe('two-factor domain flows', () => {
  it('enroll returns secret + uri for CopyField display', async () => {
    const fake = makeFakePort();
    const result = await enrollTotp(fake.port);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.factorId).toBe('factor-1');
      expect(result.data.secret).toBe('JBSWY3DPEHPK3PXP');
      expect(result.data.uri).toContain('otpauth://totp/');
    }
    expect(fake.calls.enroll).toBe(1);
  });

  it('enroll failure maps to the generic unavailable sentence', async () => {
    const fake = makeFakePort({ enrollError: 'provider exploded' });
    const result = await enrollTotp(fake.port);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).not.toContain('exploded');
      expect(result.message).toContain('not available');
    }
  });

  it('verify forwards factorId + trimmed code', async () => {
    const fake = makeFakePort();
    const result = await verifyTotp(fake.port, {
      factorId: 'factor-1',
      code: ' 123456 ',
    });
    expect(result).toEqual({ ok: true, data: null });
    expect(fake.calls.verify).toEqual([
      { factorId: 'factor-1', code: '123456' },
    ]);
  });

  it('verify rejects non-6-digit codes without calling the port', async () => {
    const fake = makeFakePort();
    for (const code of ['12345', '1234567', 'abcdef', '']) {
      const result = await verifyTotp(fake.port, { factorId: 'f', code });
      expect(result.ok).toBe(false);
    }
    expect(fake.calls.verify).toEqual([]);
  });

  it('verify provider failure maps to one honest sentence', async () => {
    const fake = makeFakePort({ verifyError: 'invalid_totp' });
    const result = await verifyTotp(fake.port, {
      factorId: 'factor-1',
      code: '000000',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toBe('That code did not work. Try again.');
    }
  });

  it('list + disable forward correctly', async () => {
    const fake = makeFakePort();
    const listed = await listTotpFactors(fake.port);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.data[0]?.status).toBe('verified');
    }
    const disabled = await disableTotp(fake.port, 'factor-1');
    expect(disabled).toEqual({ ok: true, data: null });
    expect(fake.calls.disable).toEqual(['factor-1']);
  });
});
