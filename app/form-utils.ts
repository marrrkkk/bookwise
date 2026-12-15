import type { ActionResult } from '@/lib/actions/result';

// Shared ActionResult -> form wiring for the client forms (P8):
// fieldErrors for fields the form actually renders map onto
// react-hook-form via the caller's typed setError. fieldErrors for
// UNRENDERED fields (e.g. invite email/token conflicts) are never
// dropped silently: they collect into the returned form-level
// message (joined with the top-level message when present and not
// already one of them), so every failure is visible somewhere.
// Success returns null, as does a failure fully covered by bound
// field errors.
export function applyActionError(
  result: ActionResult<unknown>,
  setError: (field: string, message: string) => void,
  renderedFields: readonly string[],
): string | null {
  if (result.ok) {
    return null;
  }
  const unbound: string[] = [];
  if (result.fieldErrors) {
    for (const [field, message] of Object.entries(result.fieldErrors)) {
      if (renderedFields.includes(field)) {
        setError(field, message);
      } else {
        unbound.push(message);
      }
    }
  }
  if (unbound.length === 0) {
    // Fully field-covered validation failure: no form-level alert
    // (it would duplicate the first field error). A failure with no
    // fieldErrors at all still surfaces its top-level message.
    return result.fieldErrors && Object.keys(result.fieldErrors).length > 0
      ? null
      : result.message;
  }
  const parts: string[] = [];
  if (result.message && !unbound.includes(result.message)) {
    parts.push(result.message);
  }
  parts.push(...unbound);
  return parts.join(' ');
}
