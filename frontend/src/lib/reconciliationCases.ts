import type { CaseAmount, MoneyState, ReconciliationCase } from "@/api/reconciliationCases";

/**
 * Presentation guards for reconciliation cases. No financial recommendation is
 * computed here — the backend owns that. These functions exist so the UI cannot
 * accidentally state something the backend did not: a missing amount never
 * renders as zero, a proposal is never shown as cash, and currencies are never
 * added together.
 */

/**
 * Only settled money has actually moved. A booked amount is an accounting record,
 * not cash: a booked supplier credit is not a received refund (backend review).
 */
export function isCashState(state: MoneyState): boolean {
  return state === "settled";
}

/** Booked means recorded in the ledger; it is real accounting, but not cash. */
export function isBookedState(state: MoneyState): boolean {
  return state === "booked";
}

/** Proposed, expected and reviewed amounts are claims, not balances. */
export function isClaimState(state: MoneyState): boolean {
  return state === "proposed" || state === "expected" || state === "reviewed";
}

/**
 * Convert a decimal string to integer minor units. Returns null for anything
 * that is not a finite decimal — never 0, because 0 is a real amount.
 */
export function toMinorUnits(value: string | null | undefined, currency?: string | null): number | null {
  if (value == null) return null;
  const trimmed = String(value).trim();
  if (trimmed === "") return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return null;
  const exponent = currency === "JPY" || currency === "KRW" ? 0 : 2;
  return Math.round(parsed * 10 ** exponent);
}

export function formatMinorUnits(minor: number | null, currency: string | null | undefined): string {
  if (minor == null) return "Not stated";
  const code = currency && /^[A-Z]{3}$/.test(currency) ? currency : null;
  if (!code) return minor === 0 ? "0" : `${(minor / 100).toFixed(2)} (no currency)`;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: code,
      maximumFractionDigits: code === "JPY" || code === "KRW" ? 0 : 2,
    }).format(minor / 10 ** (code === "JPY" || code === "KRW" ? 0 : 2));
  } catch {
    return `${(minor / 100).toFixed(2)} ${code}`;
  }
}

/** Renders one case amount. `state` is always carried through, never inferred. */
export function describeAmount(amount: CaseAmount | null | undefined): {
  text: string;
  state: MoneyState;
  cash: boolean;
  known: boolean;
} {
  if (!amount) return { text: "Not stated", state: "unknown", cash: false, known: false };
  const minor = toMinorUnits(amount.amount, amount.currency);
  return {
    text: minor == null ? "Not stated" : formatMinorUnits(minor, amount.currency),
    state: amount.state,
    cash: isCashState(amount.state),
    known: minor != null,
  };
}

export interface CurrencyTotal {
  /** Null when amounts are mixed, missing, or no amounts were supplied. */
  total: string | null;
  currency: string | null;
  mixed: boolean;
  missing: boolean;
}

/**
 * Sums amounts only when every one shares a single currency and is present.
 * Otherwise it refuses: a mixed-currency or partial total is a fabricated number.
 */
export function sumSameCurrency(amounts: (CaseAmount | null | undefined)[]): CurrencyTotal {
  const present = amounts.filter((a): a is CaseAmount => !!a && a.amount != null && a.amount !== "");
  if (present.length === 0) return { total: null, currency: null, mixed: false, missing: true };
  if (present.length !== amounts.length) return { total: null, currency: null, mixed: false, missing: true };
  const currencies = new Set(present.map((a) => a.currency ?? ""));
  if (currencies.size !== 1 || [...currencies][0] === "") {
    return { total: null, currency: null, mixed: true, missing: false };
  }
  const currency = [...currencies][0];
  const minors = present.map((a) => toMinorUnits(a.amount, currency));
  if (minors.some((m) => m == null)) return { total: null, currency, mixed: false, missing: true };
  const sum = (minors as number[]).reduce((acc, m) => acc + m, 0);
  return { total: formatMinorUnits(sum, currency), currency, mixed: false, missing: false };
}

/**
 * A case may not produce a single headline number unless every amount it wants
 * to headline shares one currency. Returns the amounts that block it.
 */
export function mixedCurrencyBlocks(c: ReconciliationCase): CaseAmount[] {
  const currencies = new Set(
    Object.values(c.amounts)
      .filter((a): a is CaseAmount => !!a && !!a.currency)
      .map((a) => a.currency as string),
  );
  if (currencies.size <= 1) return [];
  return Object.values(c.amounts).filter((a): a is CaseAmount => !!a && !!a.currency);
}

export function freshnessLabel(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "freshness unknown";
  const s = Math.max(0, Math.round(seconds));
  if (s < 120) return `${s}s ago`;
  if (s < 7200) return `${Math.round(s / 60)}m ago`;
  if (s < 172800) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
