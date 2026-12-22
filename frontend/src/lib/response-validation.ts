/**
 * Shared response-shape guards.
 *
 * A malformed 200 response is not an empty result. `recordArray` returns
 * `null` for a value that is not an array *or* for an array that contains
 * non-record entries, so a screen can show a read failure instead of
 * rendering "no records" over data it never understood.
 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function recordArray<T = unknown>(value: unknown): T[] | null {
  if (!Array.isArray(value)) return null;
  for (const entry of value) {
    if (!isRecord(entry)) return null;
  }
  return value as T[];
}

/** A finite number or `null`; numeric strings are accepted because the API serialises decimals as strings. */
export function finiteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}
