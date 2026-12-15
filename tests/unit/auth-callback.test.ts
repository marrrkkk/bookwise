// /auth/callback handler (fix round 2): a code exchange that throws
// (unconfigured Supabase env locally — the port factory throws at call
// time) must redirect to /login?error=auth, never 500. The missing-code
// branch must land on the same target without touching the port. The
// handler is cheaply invocable here: NextRequest constructs in node,
// and every failure path in the unconfigured-env test environment
// throws before any network call.
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { GET } from '../../app/auth/callback/route';

describe('auth callback route', () => {
  it('missing code redirects to /login?error=auth', async () => {
    const response = await GET(
      new NextRequest('http://localhost/auth/callback'),
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toContain('/login?error=auth');
  });

  it('a throwing exchange (unconfigured env) redirects, never 500', async () => {
    const response = await GET(
      new NextRequest('http://localhost/auth/callback?code=x'),
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toContain('/login?error=auth');
  });
});
