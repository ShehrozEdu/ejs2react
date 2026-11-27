/**
 * Either a success carrying a `value` or a failure carrying an `error`.
 * `ok` is the discriminant: check it to narrow, just like `kind` on IR nodes.
 */
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

/**
 * Wrap a success. The error type is `never` (it can't fail), so the result
 * fits any `Result<T, E>` the caller declares.
 */
export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

/** Wrap a failure. The value type is `never`, for the same reason as `ok`. */
export function err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}
