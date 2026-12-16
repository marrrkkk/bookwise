import { NextResponse } from 'next/server';
import { completeMagicLinkHandler } from '@/lib/actions/me-handlers';

// Magic-link callback (Ruling 6): Supabase redirects here with the
// PKCE ?code= after verifying the emailed link. The handler core
// exchanges the code, reads the verified email from the session and
// claims the client account; this route only maps the outcome to a
// redirect — portal on success, the form with a notice on failure.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const url = new URL(request.url);
  const base = `/me/${slug}`;
  const code = url.searchParams.get('code');
  if (!code) {
    return NextResponse.redirect(new URL(`${base}?error=link-invalid`, url));
  }
  const result = await completeMagicLinkHandler({}, { slug, code }).catch(
    () => null,
  );
  if (result?.ok) {
    return NextResponse.redirect(new URL(result.data.redirectTo, url));
  }
  const errorName =
    !result || result.code === 'unauthenticated'
      ? 'link-invalid'
      : 'account-not-found';
  return NextResponse.redirect(new URL(`${base}?error=${errorName}`, url));
}
