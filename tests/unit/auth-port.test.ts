// I2 adapter shape over a stubbed client factory: signInWithOAuth and
// exchangeCodeForSession map supabase results/errors onto the port's
// discriminated shapes without throwing; getUser mapping still works
// through the injection seam.
import { describe, expect, it } from 'vitest';
import {
  createSupabaseAuthPort,
  type SupabaseServerClient,
} from '../../lib/auth/supabase/auth-port';

interface OAuthCall {
  provider: string;
  redirectTo?: string;
}

function stubPort(behaviour: {
  oauthError?: string;
  exchangeError?: string;
  oauthCalls: OAuthCall[];
  exchangeCalls: string[];
}) {
  const client = {
    auth: {
      signInWithOAuth: async (args: {
        provider: string;
        options?: { redirectTo?: string };
      }) => {
        behaviour.oauthCalls.push({
          provider: args.provider,
          redirectTo: args.options?.redirectTo,
        });
        return behaviour.oauthError
          ? {
              data: { provider: args.provider, url: '', redirectTo: '' },
              error: { message: behaviour.oauthError },
            }
          : {
              data: {
                provider: args.provider,
                url: 'https://provider.example/authorize',
                redirectTo: '',
              },
              error: null,
            };
      },
      exchangeCodeForSession: async (code: string) => {
        behaviour.exchangeCalls.push(code);
        return {
          data: { user: null, session: null },
          error: behaviour.exchangeError
            ? { message: behaviour.exchangeError }
            : null,
        };
      },
      getUser: async () => ({
        data: {
          user: { id: 'user-1', email: 'owner@example.test' },
          error: null,
        },
        error: null,
      }),
    },
  };
  return createSupabaseAuthPort(
    async () => client as unknown as SupabaseServerClient,
  );
}

describe('SupabaseAuthPort adapter (stubbed client)', () => {
  it('signInWithOAuth returns the provider url and forwards provider + redirectTo', async () => {
    const oauthCalls: OAuthCall[] = [];
    const port = stubPort({ oauthCalls, exchangeCalls: [] });
    const result = await port.signInWithOAuth(
      'google',
      'https://app.example/auth/callback',
    );
    expect(result).toEqual({
      url: 'https://provider.example/authorize',
      error: null,
    });
    expect(oauthCalls).toEqual([
      { provider: 'google', redirectTo: 'https://app.example/auth/callback' },
    ]);
  });

  it('signInWithOAuth surfaces provider errors as {url: null, error}', async () => {
    const port = stubPort({
      oauthCalls: [],
      exchangeCalls: [],
      oauthError: 'oauth provider disabled',
    });
    await expect(
      port.signInWithOAuth('google', 'https://app.example/auth/callback'),
    ).resolves.toEqual({ url: '', error: 'oauth provider disabled' });
  });

  it('exchangeCodeForSession forwards the code and maps success/failure', async () => {
    const exchangeCalls: string[] = [];
    const okPort = stubPort({ oauthCalls: [], exchangeCalls });
    await expect(okPort.exchangeCodeForSession('code-123')).resolves.toEqual({
      error: null,
    });
    expect(exchangeCalls).toEqual(['code-123']);

    const failPort = stubPort({
      oauthCalls: [],
      exchangeCalls: [],
      exchangeError: 'invalid code',
    });
    await expect(failPort.exchangeCodeForSession('bad-code')).resolves.toEqual({
      error: 'invalid code',
    });
  });

  it('getUser maps the verified user through the factory seam', async () => {
    const port = stubPort({ oauthCalls: [], exchangeCalls: [] });
    await expect(port.getUser()).resolves.toEqual({
      id: 'user-1',
      email: 'owner@example.test',
      displayName: null,
      identitiesCount: 0,
    });
  });
});
