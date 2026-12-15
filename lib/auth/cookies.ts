// Pure cookie-header merging for same-request session propagation
// (proxy.ts): when updateSession rotates session cookies, the refreshed
// pairs are merged into the downstream request `cookie` header (new
// values win by name) so downstream server code reads the rotated
// tokens in THIS request, not the stale ones the browser sent. The
// browser still receives the same Set-Cookie pairs on the response
// (proxy copies them, G6) — together the two close the same-request
// stale-token window. Full runtime proof remains the hosted milestone.

interface CookiePair {
  name: string;
  value: string;
}

function parseCookieHeader(header: string | null): CookiePair[] {
  if (!header) {
    return [];
  }
  const pairs: CookiePair[] = [];
  for (const segment of header.split(';')) {
    const trimmed = segment.trim();
    if (!trimmed) {
      continue;
    }
    const eq = trimmed.indexOf('=');
    if (eq === -1) {
      pairs.push({ name: trimmed, value: '' });
    } else {
      pairs.push({
        name: trimmed.slice(0, eq).trim(),
        value: trimmed.slice(eq + 1),
      });
    }
  }
  return pairs;
}

// The first `name=value` segment of a Set-Cookie string; attributes
// (Path, HttpOnly, Expires, …) are ignored.
function parseSetCookie(setCookie: string): CookiePair | null {
  const firstSegment = setCookie.split(';')[0]?.trim() ?? '';
  const eq = firstSegment.indexOf('=');
  if (eq === -1) {
    return firstSegment ? { name: firstSegment, value: '' } : null;
  }
  const name = firstSegment.slice(0, eq).trim();
  return name ? { name, value: firstSegment.slice(eq + 1) } : null;
}

// Deterministic order: existing pairs keep their order (replaced in
// place when a same-name Set-Cookie arrives); new names append in
// Set-Cookie order. Values may contain '=' (base64 padding) — only the
// first '=' separates name from value.
export function mergeSetCookiesIntoHeader(
  cookieHeader: string | null,
  setCookies: string[],
): string {
  const pairs = parseCookieHeader(cookieHeader);
  for (const setCookie of setCookies) {
    const incoming = parseSetCookie(setCookie);
    if (!incoming) {
      continue;
    }
    const existingIndex = pairs.findIndex(
      (pair) => pair.name === incoming.name,
    );
    if (existingIndex === -1) {
      pairs.push(incoming);
    } else {
      pairs[existingIndex] = incoming;
    }
  }
  return pairs.map((pair) => `${pair.name}=${pair.value}`).join('; ');
}
