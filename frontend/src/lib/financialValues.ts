/**
 * Financial value normalisation shared by the customer surfaces.
 *
 * The Batch 3 financial-correctness gate names two rules that were broken in different
 * places in the same way:
 *
 *   - a missing or malformed amount must never become zero (`Number(x || 0)`, `x || 0` in an
 *     outgoing payload);
 *   - an unknown currency must never become USD (`code || "USD"`).
 *
 * Both are about *not* inventing a financial fact. This module is the one place that decides
 * "is this a value?" — everything else keeps its own display decision.
 */

/**
 * A finite number, or `null`.
 *
 * `null`, `undefined`, `""`, whitespace, non-numeric text, `NaN`, `Infinity`, booleans,
 * objects and arrays are all "not a value". A genuine `0` (number or `"0"`) stays `0`.
 */
export function numberOrNull(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^[+-]?\d+(\.\d+)?$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * The currency an outgoing document correction should carry.
 *
 * A value the user keyed wins when it is a three-letter code; otherwise the document's own
 * value is used when the workspace returned one; otherwise `null` — an unknown currency is
 * never replaced by a default in a payload.
 */
export function currencyForPayload(typed: unknown, documentCurrency: unknown): string | null {
  const typedCode = typeof typed === "string" ? typed.trim().toUpperCase() : "";
  if (/^[A-Z]{3}$/.test(typedCode)) return typedCode;
  const existing = typeof documentCurrency === "string" ? documentCurrency.trim().toUpperCase() : "";
  if (/^[A-Z]{3}$/.test(existing)) return existing;
  return null;
}

/**
 * One authority for the currency of a keyed document correction.
 *
 * The figure shown on the line-item table and the currency sent in the outgoing payload must
 * be the same validated value — a raw keyed string in one and a resolved code in the other is
 * how the screen says GBP while the request carries something else. `display` is `"—"` when
 * there is no valid currency, never a default.
 */
export function keyingCurrency(typed: unknown, documentCurrency: unknown): { payload: string | null; display: string } {
  const payload = currencyForPayload(typed, documentCurrency);
  return { payload, display: payload ?? "—" };
}

/**
 * The first currency code that was actually returned, upper-cased, or `null`.
 *
 * A blank string, whitespace, a non-string or a list with no codes yields `null` — never a
 * default currency. Callers render the absence instead of a symbol.
 */
export function currencyOrNull(...codes: unknown[]): string | null {
  for (const code of codes) {
    const text = typeof code === "string" ? code.trim().toUpperCase() : "";
    if (text) return text;
  }
  return null;
}
