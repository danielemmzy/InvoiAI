/**
 * One financial and date formatter for the AP surfaces.
 *
 * Before this module the AP Overview, Aging, Exceptions and Payments screens
 * each carried their own copy with different locales (`en-US` in one, `en-GB`
 * in another) and different guesses for a missing currency (`"USD"` in three of
 * them, a literal `$` in a chart axis). A guessed currency states something the
 * service never reported, so a missing currency is now shown as "currency not
 * reported" with the authoritative number beside it, never as USD.
 */

export const CURRENCY_NOT_REPORTED = "currency not reported";

const NUMBER_LOCALE = "en-GB";

/** Formats an amount with the currency the service reported. */
export function money(
  value: number | string | null | undefined,
  currency?: string | null,
  options?: { maximumFractionDigits?: number },
): string {
  if (value === null || value === undefined || value === "") return "—";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "—";
  const digits = options?.maximumFractionDigits ?? 2;
  const code = (currency ?? "").trim().toUpperCase();
  if (!code) {
    return `${amount.toLocaleString(NUMBER_LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits })} (${CURRENCY_NOT_REPORTED})`;
  }
  try {
    return new Intl.NumberFormat(NUMBER_LOCALE, {
      style: "currency",
      currency: code,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(amount);
  } catch {
    return `${code} ${amount.toLocaleString(NUMBER_LOCALE, { maximumFractionDigits: digits })}`;
  }
}

/**
 * Compact axis label (`12k`). The currency symbol is only prefixed when the
 * service reported a currency; an unknown currency is never rendered as `$`.
 */
export function compactMoney(value: number | null | undefined, currency?: string | null): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  const amount = Number(value);
  const code = (currency ?? "").trim().toUpperCase();
  if (!code) return `${Math.round(amount / 1000)}k`;
  try {
    const formatted = new Intl.NumberFormat(NUMBER_LOCALE, {
      style: "currency",
      currency: code,
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(amount);
    return formatted;
  } catch {
    return `${code} ${Math.round(amount / 1000)}k`;
  }
}

/** Formats an integer count. A missing or non-finite value is "—", never 0. */
export function countLabel(value: unknown): string {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  return Number.isFinite(n) ? new Intl.NumberFormat(NUMBER_LOCALE).format(n) : "—";
}

/** Short calendar date (`12 Mar 2026`). Missing or unparsable values stay honest. */
export function shortDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(NUMBER_LOCALE, { day: "2-digit", month: "short", year: "numeric" });
}

/** Date parsed at local midnight for plain `YYYY-MM-DD` values. */
export function dayLabel(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(NUMBER_LOCALE, { day: "2-digit", month: "short", year: "numeric" });
}
