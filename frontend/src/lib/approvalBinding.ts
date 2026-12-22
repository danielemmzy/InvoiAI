/**
 * Document ↔ approval identity binding.
 *
 * An approval decision is a financial mutation on one invoice. The queue is read
 * for a whole workspace, so the step that happens to be rendered must be proven to
 * belong to the invoice on screen before it can be acted on. Display names are
 * never the authority: the document id is, and every other identity field is a
 * cross-check whose disagreement blocks the action instead of being averaged away.
 */

export type ApprovalBindingReason =
  /** The step names the invoice this page is showing. */
  | "bound"
  /** The step belongs to a different document. */
  | "foreign-document"
  /** The page has no readable document identity to bind against. */
  | "document-unreadable"
  /** The step does not state which document it belongs to. */
  | "missing-identity"
  /** Both sides state an invoice number, and they disagree. */
  | "number-conflict"
  /** Both sides state a currency, and they disagree. */
  | "currency-conflict"
  /** Both sides state a total, and they disagree by more than a cent. */
  | "amount-conflict"
  /** Both sides name a supplier, and they disagree. */
  | "vendor-conflict";

export interface ApprovalBindingVerdict {
  /** True only when the step may be decided from this page. */
  bound: boolean;
  reason: ApprovalBindingReason;
  /** Plain-language explanation for the operator. Never used as authorisation. */
  detail: string;
}

export interface ApprovalIdentity {
  documentId?: string | null;
  documentNumber?: string | null;
  totalAmount?: number | string | null;
  currency?: string | null;
  vendorName?: string | null;
}

const DETAIL: Record<ApprovalBindingReason, string> = {
  bound: "",
  "foreign-document": "This approval step belongs to a different invoice, so it cannot be decided from this document.",
  "document-unreadable": "This invoice's own identity could not be read, so its approvals cannot be confirmed as belonging to it.",
  "missing-identity": "This approval step does not state which invoice it belongs to, so it cannot be decided from here.",
  "number-conflict": "This approval step's invoice number disagrees with the invoice on this page.",
  "currency-conflict": "This approval step's currency disagrees with the invoice on this page.",
  "amount-conflict": "This approval step's total disagrees with the invoice on this page.",
  "vendor-conflict": "This approval step's supplier disagrees with the invoice on this page.",
};

function normaliseName(value: string | null | undefined): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function normaliseNumberish(value: string | null | undefined): string {
  return String(value ?? "").replace(/\s+/g, "").toLowerCase();
}

function finiteAmount(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Bind one approval step to the document being displayed.
 *
 * `document` is the page's own authoritative identity (route id plus the invoice
 * block the workspace returned). `step` is the queue row. A check only applies
 * when both sides state the field: an absent value is "not stated", never a match.
 */
export function assessApprovalBinding(
  document: ApprovalIdentity | null | undefined,
  step: ApprovalIdentity | null | undefined,
): ApprovalBindingVerdict {
  const verdict = (reason: ApprovalBindingReason): ApprovalBindingVerdict => ({ bound: reason === "bound", reason, detail: DETAIL[reason] });

  const documentId = String(document?.documentId ?? "").trim();
  if (!documentId) return verdict("document-unreadable");

  const stepDocumentId = String(step?.documentId ?? "").trim();
  if (!stepDocumentId) return verdict("missing-identity");
  if (stepDocumentId !== documentId) return verdict("foreign-document");

  // The number and the figures corroborate the id, and are compared only when both
  // sides state one. A surface that does not show an invoice number cannot turn a
  // legitimate step into an undecidable one.
  const documentNumber = normaliseNumberish(document?.documentNumber);
  const stepNumber = normaliseNumberish(step?.documentNumber);
  if (documentNumber && stepNumber && documentNumber !== stepNumber) return verdict("number-conflict");

  const documentCurrency = String(document?.currency ?? "").trim().toUpperCase();
  const stepCurrency = String(step?.currency ?? "").trim().toUpperCase();
  if (documentCurrency && stepCurrency && documentCurrency !== stepCurrency) return verdict("currency-conflict");

  const documentAmount = finiteAmount(document?.totalAmount);
  const stepAmount = finiteAmount(step?.totalAmount);
  // One cent of tolerance absorbs the difference between a decimal string and a float;
  // the comparison is done in whole cents so binary fractions cannot fake a conflict.
  if (documentAmount !== null && stepAmount !== null && Math.round(Math.abs(documentAmount - stepAmount) * 100) > 1) {
    return verdict("amount-conflict");
  }

  const documentVendor = normaliseName(document?.vendorName);
  const stepVendor = normaliseName(step?.vendorName);
  if (documentVendor && stepVendor && documentVendor !== stepVendor) return verdict("vendor-conflict");

  return verdict("bound");
}
