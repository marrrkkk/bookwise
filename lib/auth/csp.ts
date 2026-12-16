// Pure CSP builder: imports nothing, so the proxy and unit tests share one
// policy definition. proxy.ts owns the nonce lifecycle (per-request UUID,
// `x-nonce` request header); this module only renders directives.

export interface BuildContentSecurityPolicyOptions {
  nonce: string;
  isDev: boolean;
  supabaseUrl?: string;
  allowFraming?: boolean;
}

export function isEmbedPath(pathname: string): boolean {
  return pathname === '/embed' || pathname.startsWith('/embed/');
}

function supabaseConnectOrigins(supabaseUrl: string): string[] {
  try {
    const url = new URL(supabaseUrl);
    const wsProtocol = url.protocol === 'http:' ? 'ws:' : 'wss:';
    return [url.origin, `${wsProtocol}//${url.host}`];
  } catch {
    return [];
  }
}

export function buildContentSecurityPolicy(
  opts: BuildContentSecurityPolicyOptions,
): string {
  const { nonce, isDev, supabaseUrl, allowFraming = false } = opts;

  // 'strict-dynamic' lets nonce-bearing Next runtime scripts load the chunks
  // they spawn; 'self' remains for same-origin scripts not spawned by them.
  // 'unsafe-eval' is dev-only (React Refresh / dev eval) and never in prod.
  // Phase 9: Stripe.js (js.stripe.com) loads the Elements loader script.
  const scriptSrc = [
    `'self'`,
    `'nonce-${nonce}'`,
    `'strict-dynamic'`,
    'https://js.stripe.com',
    ...(isDev ? [`'unsafe-eval'`] : []),
  ].join(' ');

  // Styles carry no nonce: Next/Tailwind emit inline <style> elements that do
  // not propagate the script nonce, so 'unsafe-inline' is required here.
  // Style injection cannot execute script, unlike script-src.
  const styleSrc = `'self' 'unsafe-inline'`;

  // Dev also allows the HMR websocket (ws:/wss:), as the pre-proxy static
  // policy in next.config.js did; production never gets it.
  const connectSrc = [
    `'self'`,
    ...(supabaseUrl ? supabaseConnectOrigins(supabaseUrl) : []),
    ...(isDev ? ['ws:', 'wss:'] : []),
  ].join(' ');

  return [
    `default-src 'self'`,
    `script-src ${scriptSrc}`,
    `style-src ${styleSrc}`,
    `img-src 'self' data: blob:`,
    `font-src 'self' data:`,
    `connect-src ${connectSrc}`,
    // Phase 9: Stripe Elements frames (js.stripe.com) carry the card fields.
    `frame-src 'self' https://js.stripe.com`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors ${allowFraming ? '*' : `'none'`}`,
  ].join('; ');
}

// Plan Task P2 interface name; canonical implementation above.
export const buildCspHeaders = buildContentSecurityPolicy;

export function securityHeaders(
  opts: BuildContentSecurityPolicyOptions,
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Security-Policy': buildContentSecurityPolicy(opts),
  };
  // 09-security-and-observability §1 pins HSTS with exactly this value.
  // Production only: preloading an http dev origin is pointless, and a
  // preload pin must never be served for localhost.
  if (!opts.isDev) {
    headers['Strict-Transport-Security'] =
      'max-age=63072000; includeSubDomains; preload';
  }
  return headers;
}
