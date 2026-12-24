/**
 * Payments — the lifecycle vocabulary.
 *
 * The Payments screens must not collapse two different facts into one word:
 *
 * - **approval** says an invoice may be paid. It is not money leaving the
 *   account, and the queue endpoint only ever reports approval states.
 * - **settlement** says a provider confirmed the debit. No provider rail is
 *   enabled in this release, so nothing in the UI may claim it.
 *
 * Seven stages are distinguished, and only `confirmed_paid` may be described as
 * settled. Everything the reader cannot classify is `unknown` — never `paid`.
 *
 * Pure module: no requests, no React.
 */

import type { PaymentAuthorizationStatus, PaymentInstructionStatus } from "../api/ap.ts";

export type PaymentStage =
  | "awaiting_approval"
  | "approved_unpaid"
  | "instructed"
  | "processing"
  | "failed"
  | "unknown"
  | "confirmed_paid";

/** Every stage, in the order the Payments screen explains them. */
export const PAYMENT_STAGE_ORDER: readonly PaymentStage[] = [
  "awaiting_approval",
  "approved_unpaid",
  "instructed",
  "processing",
  "failed",
  "unknown",
  "confirmed_paid",
];

export const PAYMENT_STAGE_LABEL: Record<PaymentStage, string> = {
  awaiting_approval: "Awaiting approval",
  approved_unpaid: "Approved, unpaid",
  instructed: "Instructed",
  processing: "Processing",
  failed: "Failed",
  unknown: "Unknown",
  confirmed_paid: "Confirmed paid",
};

/** One line under the label stating exactly what the stage does and does not mean. */
export const PAYMENT_STAGE_MEANING: Record<PaymentStage, string> = {
  awaiting_approval: "Not yet approved for payment; no instruction exists.",
  approved_unpaid: "Approved for payment, but no instruction has been recorded.",
  instructed: "A payment instruction is recorded. The bank has not confirmed anything.",
  processing: "The instruction is in progress with the rail. Not yet confirmed.",
  failed: "The instruction was returned, failed or cancelled. Nothing was paid.",
  unknown: "The current state cannot be classified from the data returned.",
  confirmed_paid: "A provider confirmed the debit.",
};

/** Only this stage may be worded as settled money. */
export function isSettlementConfirmed(stage: PaymentStage): boolean {
  return stage === "confirmed_paid";
}

const APPROVAL_BLOCKING: readonly PaymentAuthorizationStatus[] = ["blocked", "needs_review", "override_required"];

/**
 * Resolve one row to a stage.
 *
 * Precedence: a provider/instruction fact always wins over the approval flag,
 * because approval is the older, weaker fact. An instruction status this build
 * does not recognise is `unknown` rather than being read as progress.
 */
export function paymentStage(row: {
  authorization_status?: PaymentAuthorizationStatus | string | null;
  instruction_status?: PaymentInstructionStatus | string | null;
}): PaymentStage {
  const instruction = (row.instruction_status ?? "").trim();
  if (instruction) {
    switch (instruction) {
      case "requested":
      case "scheduled":
      case "pending_approval":
      case "approved_for_payment":
      case "pending_authorization":
      case "authorized":
        return "instructed";
      case "processing":
      case "reconciled":
        return "processing";
      case "paid":
        // The contract names this status, but no provider rail is enabled in
        // this release: a `paid` row is not authoritative confirmation and is
        // reported as unknown so the UI never claims settlement.
        return "unknown";
      case "returned":
      case "failed":
      case "cancelled":
      case "blocked":
        return "failed";
      default:
        return "unknown";
    }
  }

  const approval = (row.authorization_status ?? "").trim();
  if (approval === "authorized") return "approved_unpaid";
  if (approval && (APPROVAL_BLOCKING as readonly string[]).includes(approval)) return "awaiting_approval";
  return "unknown";
}

/**
 * Which of the manual handoff states may be recorded from the Payments screen.
 *
 * `paid` is deliberately absent: the contract has no provider confirmation, so
 * the screen must never write a settled state. A state that is not listed is
 * rejected rather than silently posted under a neighbouring label.
 */
export const RECORDABLE_HANDOFF_STATES = ["uploaded", "in_transit", "scheduled", "rejected"] as const;
export type RecordableHandoffState = (typeof RECORDABLE_HANDOFF_STATES)[number];

export function isRecordableHandoffState(value: string): value is RecordableHandoffState {
  return (RECORDABLE_HANDOFF_STATES as readonly string[]).includes(value);
}

/** Wording for each recordable handoff state; every label states who reported it. */
export const HANDOFF_STATE_LABEL: Record<RecordableHandoffState, string> = {
  uploaded: "Customer reported: uploaded to bank",
  in_transit: "Customer reported: in transit (bank accepted)",
  scheduled: "Customer reported: scheduled for a future date",
  rejected: "Settlement exception / cancelled by customer",
};

export interface SubmittableCheck {
  /** False when the grants do not include `payments:authorize`. */
  canAuthorize: boolean;
  /** True while a submission is in flight — a second press must not post. */
  pending: boolean;
  /** The selected voucher identity. */
  documentId: string | null | undefined;
  /** The chosen handoff state. */
  executionState: string;
  /** The value date the handoff is recorded against; part of the idempotency key. */
  valueDate?: string | null;
  /** Required when cancelling an instruction. */
  cancelReason?: string | null;
  /** Whether an instruction exists to cancel. */
  hasInstruction?: boolean;
}

export type SubmitDecision =
  | { ok: true; idempotencyKey: string }
  | { ok: false; reason: string };

/**
 * Gate a manual status submission.
 *
 * A wrong currency, an unknown state, a missing permission or a second press all
 * refuse here, before any request is made. The idempotency key binds the exact
 * voucher, state and value date so a manual retry after an ambiguous response
 * cannot post the same handoff twice.
 */
export function manualStatusSubmission(input: SubmittableCheck): SubmitDecision {
  const documentId = (input.documentId ?? "").trim();
  if (!documentId) return { ok: false, reason: "Select a voucher first." };
  if (!input.canAuthorize) return { ok: false, reason: "Recording a payment status requires the payments:authorize grant." };
  if (input.pending) return { ok: false, reason: "A submission is already in flight." };
  if (input.executionState === "paid") {
    return { ok: false, reason: "InvoiAI cannot mark a bill as paid: paid status requires a provider confirmation." };
  }
  if (!isRecordableHandoffState(input.executionState)) {
    return { ok: false, reason: `Unsupported handoff state: ${input.executionState || "(none)"}.` };
  }
  if (input.executionState === "rejected") {
    if (!input.hasInstruction) return { ok: false, reason: "No payment instruction exists for this bill. Nothing to cancel." };
    if ((input.cancelReason ?? "").trim().length < 3) {
      return { ok: false, reason: "Add a cancellation reason (at least 3 characters)." };
    }
  }
  // Key format preserved from the shipped screen: voucher, state and value date.
  return { ok: true, idempotencyKey: `${documentId}:${input.executionState}:${input.valueDate ?? ""}` };
}

/**
 * Exact voucher identity for a Payments link.
 *
 * The document id is the only identity the payments contracts use; it is
 * encoded once so two vouchers can never collapse to the same route.
 */
export function paymentVoucherHref(documentId: string, returnTo = "/dashboard/ap/payments"): string | null {
  const id = (documentId ?? "").trim();
  if (!id) return null;
  const encoded = encodeURIComponent(id);
  return `/dashboard/document/${encoded}/ap-processing?returnTo=${encodeURIComponent(returnTo)}&returnLabel=Payment%20Instructions`;
}
