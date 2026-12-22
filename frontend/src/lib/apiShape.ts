/**
 * Contract-shape guards for API answers.
 *
 * The backend is authoritative, but its *shape* is not guaranteed: a partial,
 * legacy or mis-routed answer can be `null`, a string, or an array of nulls.
 * Those used to reach components and throw a TypeError into the error boundary,
 * which is both a worse experience and a worse truth — the user sees "something
 * went wrong" instead of "this answer could not be read".
 *
 * These guards convert a wrong shape into a normal thrown error at the read
 * boundary, so the existing query error state renders the existing unreadable
 * message. They must never coerce a bad answer into `[]`, because an empty list
 * is a *claim* ("this workspace has no suppliers") that the payload did not make.
 */

export class UnreadablePayloadError extends Error {
  constructor(expected: string) {
    super(`Unexpected payload shape: expected ${expected}`);
    this.name = "UnreadablePayloadError";
  }
}

/** An answer that must be a list of records. */
export function asList<T>(value: unknown): T[] {
  if (!Array.isArray(value)) throw new UnreadablePayloadError("a list");
  if (value.some((entry) => entry === null || typeof entry !== "object")) {
    throw new UnreadablePayloadError("a list of records");
  }
  return value as T[];
}

/** An answer that must be a single record. */
export function asRecord<T>(value: unknown): T {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new UnreadablePayloadError("a record");
  }
  return value as T;
}

/**
 * A paged answer: a record carrying a list of records and the total the server
 * counted. Both parts are load-bearing — the list fills the table and the total
 * is what the "Showing 1–10 of N" line and the pager claim — so neither may be
 * guessed. A bare `{ items: "nope" }` or a bare `null` fails here instead of
 * reaching `rows.map`.
 */
export interface PagedList<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  [key: string]: unknown;
}

export function asPagedList<T>(value: unknown, field = "items"): PagedList<T> {
  const record = asRecord<Record<string, unknown>>(value);
  const items = asList<T>(record[field]);
  const count = (name: string): number => {
    const raw = record[name];
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      throw new UnreadablePayloadError(`a numeric ${name} alongside "${field}"`);
    }
    return raw;
  };
  return { ...record, items, total: count("total"), limit: count("limit"), offset: count("offset") };
}

/** An answer that may legitimately be absent (a 204 or an empty body). */
export function asOptionalRecord<T>(value: unknown): T | null {
  if (value === null || value === undefined) return null;
  return asRecord<T>(value);
}

/**
 * A list reader that never throws, for surfaces that already render an explicit
 * "could not be loaded" / "no records were returned" state.
 *
 * Use this only where the surrounding copy says the absence is unknown. Never
 * use it for a figure that would read as a confirmed financial zero — those go
 * through `asList`, so the read fails instead of claiming a balance.
 */
export function safeList<T>(value: unknown): T[] {
  return Array.isArray(value)
    ? (value.filter((entry) => entry !== null && typeof entry === "object") as T[])
    : [];
}
