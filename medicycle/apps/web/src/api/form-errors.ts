import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { toApiError } from './client';

/**
 * Puts server-side field errors on the matching inputs. Returns the message to show above the form
 * when no field-level error could be shown, otherwise null.
 */
export function applyServerErrors<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fields: ReadonlyArray<Path<T>>,
): string | null {
  const apiError = toApiError(error);
  let matched = 0;
  for (const detail of apiError.details ?? []) {
    if ((fields as readonly string[]).includes(detail.path)) {
      setError(
        detail.path as Path<T>,
        { type: 'server', message: detail.message },
        { shouldFocus: matched === 0 },
      );
      matched += 1;
    }
  }
  return matched > 0 ? null : apiError.message;
}
