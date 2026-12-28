/**
 * Supplier advance allocation arithmetic (SRI-02 / SRI-02R / SRI-03).
 *
 * The approved scenario is one PO of GBP 20,000 with a GBP 6,000 advance, later
 * invoiced by two partial final invoices. The screen has to show three distinct
 * figures — the advance that exists, the amount a proposed allocation would
 * apply, and the advance that would remain — without ever applying it.
 *
 * The hard rule this module enforces: **one advance unit is never deducted
 * twice**. Every existing application is counted once against the advance, a
 * repeated allocation identity is refused, and a proposed application cannot
 * exceed the exact remaining balance. Nothing here writes, reserves or posts.
 */

import { compareExact, renderExact, subtractExact, addExact, isExactAmountString } from "./sriDecimal.ts";

export interface AdvanceApplication {
  /** Stable identity of the recorded application, if the service returned one. */
  application_id: string;
  invoice_id?: string | null;
  amount: string | null;
  currency: string | null;
}

export interface AdvancePosition {
  advance_id: string;
  currency: string | null;
  /** The recorded advance amount, exact decimal string, or null when unknown. */
  recorded_amount: string | null;
  /** The service's own state for the amount. `known_zero` is the only zero. */
  state?: string | null;
  applications: AdvanceApplication[];
}

export type AdvanceBlockReason =
  | "amount_unavailable"
  | "currency_unavailable"
  | "application_amount_unavailable"
  | "application_currency_mismatch"
  | "duplicate_application_identity"
  | "foreign_invoice"
  | "already_applied"
  | "over_application";

export interface AppliedRecord {
  application_id: string;
  amount: string;
}

export interface AdvancePositionResult {
  /** True only when every input was exact and consistent enough to do arithmetic. */
  exact: boolean;
  currency: string | null;
  recorded: string | null;
  /** Sum of the applications that were counted exactly once. */
  applied: string | null;
  /**
   * recorded − applied, stated only when every input was exact. A position with a
   * withheld application has no usable remainder.
   */
  remaining: string | null;
  counted: AppliedRecord[];
  /** Applications that could not be counted, with the reason they were withheld. */
  withheld: { application_id: string; reason: AdvanceBlockReason }[];
  reasons: AdvanceBlockReason[];
}

/**
 * The advance position after every recorded application, each counted once.
 *
 * A duplicate `application_id` is withheld rather than counted again, so a
 * service that returns the same application twice cannot make an advance look
 * smaller than it is. A missing amount or a foreign currency makes the position
 * inexact instead of guessing.
 */
export function advancePosition(advance: AdvancePosition): AdvancePositionResult {
  const reasons: AdvanceBlockReason[] = [];
  const withheld: { application_id: string; reason: AdvanceBlockReason }[] = [];
  const counted: AppliedRecord[] = [];

  const currency = (advance.currency ?? "").trim().toUpperCase() || null;
  const recorded = advance.recorded_amount;

  if (currency === null) reasons.push("currency_unavailable");
  if (!isExactAmountString(recorded)) reasons.push("amount_unavailable");

  const seen = new Set<string>();
  let appliedSum: string | null = "0";

  for (const application of advance.applications ?? []) {
    const id = (application.application_id ?? "").trim();
    if (id === "" || seen.has(id)) {
      withheld.push({ application_id: id || "(unnamed)", reason: "duplicate_application_identity" });
      reasons.push("duplicate_application_identity");
      continue;
    }
    seen.add(id);
    if (!isExactAmountString(application.amount)) {
      withheld.push({ application_id: id, reason: "application_amount_unavailable" });
      reasons.push("application_amount_unavailable");
      continue;
    }
    const appCurrency = (application.currency ?? "").trim().toUpperCase();
    if (currency !== null && appCurrency !== "" && appCurrency !== currency) {
      withheld.push({ application_id: id, reason: "application_currency_mismatch" });
      reasons.push("application_currency_mismatch");
      continue;
    }
    appliedSum = appliedSum === null ? null : addExact(appliedSum, application.amount as string);
    counted.push({ application_id: id, amount: application.amount as string });
  }

  const recordedValid = isExactAmountString(recorded);
  const rawRemaining =
    recordedValid && appliedSum !== null ? subtractExact(recorded as string, appliedSum) : null;

  if (recordedValid && rawRemaining !== null && compareExact(rawRemaining, "0") === -1) {
    reasons.push("over_application");
  }

  const exact = reasons.length === 0 && rawRemaining !== null;
  return {
    exact,
    currency,
    recorded: recordedValid ? (recorded as string) : null,
    applied: appliedSum,
    // A remainder is stated only when every input was exact: an under-counted
    // application would overstate what is left, so it is withheld instead.
    remaining: exact ? rawRemaining : null,
    counted,
    withheld,
    reasons: [...new Set(reasons)],
  };
}

export interface ProposedAllocation {
  invoice_id: string;
  invoice_amount: string | null;
  currency: string | null;
}

export interface AllocationProposal {
  /** What the service may apply, exactly, or null when it may not be computed. */
  proposed_application: string | null;
  /** Final invoice amount minus the proposed application — never applied here. */
  proposed_payable: string | null;
  /** Advance remaining after the proposal (hypothetical, still not applied). */
  remaining_after: string | null;
  /** True when a recorded application already targets this invoice. */
  already_applied: boolean;
  reasons: AdvanceBlockReason[];
  /** Always true on this contract: a proposal is not an application. */
  not_applied: true;
}

/**
 * Proposes how much of a remaining advance would apply to one final invoice.
 *
 * The proposal is capped by the exact remaining advance, so the same units can
 * never be proposed against two invoices: the caller passes the position that
 * already includes every counted application, and the second call for the same
 * invoice is refused rather than re-consuming the advance.
 */
export function proposeAllocation(
  position: AdvancePositionResult,
  invoice: ProposedAllocation,
  applications: AdvanceApplication[] = [],
): AllocationProposal {
  const reasons: AdvanceBlockReason[] = [];
  const alreadyApplied = invoiceHasApplication(position, invoice.invoice_id, applications);

  // The same invoice cannot consume the advance twice: a recorded application
  // against this invoice blocks a second proposal rather than repeating it.
  if (alreadyApplied) reasons.push("already_applied");

  if (!position.exact || position.remaining === null) reasons.push("amount_unavailable");
  if (position.currency === null) reasons.push("currency_unavailable");

  const invoiceCurrency = (invoice.currency ?? "").trim().toUpperCase();
  if (position.currency !== null && invoiceCurrency !== position.currency) {
    reasons.push("application_currency_mismatch");
  }
  if (!isExactAmountString(invoice.invoice_amount)) reasons.push("amount_unavailable");

  if (reasons.length > 0) {
    return {
      proposed_application: null,
      proposed_payable: null,
      remaining_after: null,
      already_applied: alreadyApplied,
      reasons: [...new Set(reasons)],
      not_applied: true,
    };
  }

  const remaining = position.remaining as string;
  const invoiceAmount = invoice.invoice_amount as string;
  // Apply the smaller of the two: the advance cannot exceed the invoice, and the
  // invoice cannot consume more advance than remains.
  const proposed = compareExact(remaining, invoiceAmount) === -1 ? remaining : invoiceAmount;
  return {
    proposed_application: proposed,
    proposed_payable: subtractExact(invoiceAmount, proposed),
    remaining_after: subtractExact(remaining, proposed),
    already_applied: alreadyApplied,
    reasons: [],
    not_applied: true,
  };
}

/** One invoice already carries a counted application. */
export function invoiceHasApplication(
  position: AdvancePositionResult,
  invoiceId: string,
  applications: AdvanceApplication[],
): boolean {
  const counted = new Set(position.counted.map((entry) => entry.application_id));
  return applications.some(
    (entry) => counted.has(entry.application_id) && (entry.invoice_id ?? "") === invoiceId,
  );
}

/**
 * Describes the advance in the words the board uses. A state the service
 * reported is repeated verbatim; nothing is upgraded to "available".
 */
export function advanceStateLabel(state: string | null | undefined): string {
  switch ((state ?? "").trim()) {
    case "known_zero":
      return "No advance recorded";
    case "unavailable":
      return "Advance not readable";
    case "unknown":
      return "Advance not established";
    case "recorded_not_confirmed_available":
      return "Recorded — not confirmed available";
    case "requested_not_paid":
      return "Requested — not paid";
    case "partial":
      return "Partial evidence";
    default:
      return state ? state.replaceAll("_", " ") : "Advance not established";
  }
}

export { renderExact };
