// Post-auth redirect target validation (the proxy preserves ?next= on
// the /login redirect; the login page + /auth/callback consume it
// here). Only same-origin absolute paths survive: must start with a
// single '/', never '//' (protocol-relative) or a backslash trick.
// Hardened (review fix round 1): control chars / whitespace anywhere
// and backslashes are rejected in BOTH the raw and the percent-decoded
// form, as is a decoded form starting with '//' (so /%2f%2fevil and
// /%09/evil cannot smuggle a protocol-relative or whitespace-prefixed
// target past the raw checks). Decoding is manual and never throws on
// malformed '%' sequences. Anything else falls back to /app.
const FORBIDDEN_CHARS = /[\u0000-\u0020\u007F\\]/;

function decodePercent(value: string): string {
  return value.replace(/%([0-9a-fA-F]{2})/g, (match, hex: string) => {
    const code = Number.parseInt(hex, 16);
    // ASCII only: control/space/backslash/slash smuggling is ASCII;
    // non-ASCII bytes stay encoded and cannot alter path structure.
    return code <= 0x7f ? String.fromCharCode(code) : match;
  });
}

export function safeNextPath(value: string | null | undefined): string {
  if (!value || !value.startsWith('/')) {
    return '/app';
  }
  const decoded = decodePercent(value);
  if (
    decoded.startsWith('//') ||
    FORBIDDEN_CHARS.test(value) ||
    FORBIDDEN_CHARS.test(decoded)
  ) {
    return '/app';
  }
  return value;
}
