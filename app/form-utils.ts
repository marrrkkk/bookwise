import type { ActionResult } from '@/lib/actions/result';

// Shared ActionResult -> form wiring for the client forms (P8):
// fieldErrors map onto react-hook-form fields (the caller binds its
// typed setError); a failure without field errors is returned as the
// form-level message for an Alert. Validation failures with field
// errors never ALSO produce a form-level alert (the message would
// duplicate the first field error). Success returns null.
export function applyActionError(
  result: ActionResult<unknown>,
  setError: (field: string, message: string) => void,
): string | null {
  if (result.ok) {
    return null;
  }
  if (result.fieldErrors && Object.keys(result.fieldErrors).length > 0) {
    for (const [field, message] of Object.entries(result.fieldErrors)) {
      setError(field, message);
    }
    return null;
  }
  return result.message;
}
