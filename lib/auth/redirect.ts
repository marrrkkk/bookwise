// Post-auth redirect target validation (the proxy preserves ?next= on
// the /login redirect; the login page + /auth/callback consume it
// here). Only same-origin absolute paths survive: must start with a
// single '/', never '//' (protocol-relative) or a backslash trick.
// Anything else falls back to /app.
export function safeNextPath(value: string | null | undefined): string {
  if (
    !value ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\')
  ) {
    return '/app';
  }
  return value;
}
