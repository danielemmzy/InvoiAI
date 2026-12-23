"use client";

import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useAPInvoices, useApplyVendorCredit, useCancelVendorCredit } from "@/hooks/useAP";
import type { APInvoiceRow, VendorCredit } from "@/api/ap";
import { getErrorMessage } from "@/api/client";
import styles from "./VendorCreditActionDialog.module.css";

type CreditAction =
  | { kind: "apply"; credit: VendorCredit }
  | { kind: "cancel"; credit: VendorCredit }
  | null;

const INACTIVE_CREDIT_INVOICE_STATUSES = new Set(["paid", "void", "cancelled", "rejected"]);

interface VendorCreditActionDialogProps {
  vendorId: string;
  action: CreditAction;
  onClose: () => void;
}

export default function VendorCreditActionDialog({ vendorId, action, onClose }: VendorCreditActionDialogProps) {
  if (!action) return null;
  if (action.kind === "apply") {
    return <ApplyCreditDialog vendorId={vendorId} credit={action.credit} onClose={onClose} />;
  }
  return <CancelCreditDialog vendorId={vendorId} credit={action.credit} onClose={onClose} />;
}

function ApplyCreditDialog({ vendorId, credit, onClose }: { vendorId: string; credit: VendorCredit; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [documentId, setDocumentId] = useState("");
  const [amountText, setAmountText] = useState("");
  const submitted = useRef(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const pageSize = 50;
  const invoices = useAPInvoices({
    vendor_id: vendorId,
    currency: credit.currency,
    search: debouncedSearch || undefined,
    limit: pageSize,
    offset,
    sort_by: "due_date",
    sort_order: "asc",
  });
  const apply = useApplyVendorCredit(vendorId);
  const remainingAmount = readableAmount(credit.remaining_amount);
  // A credit in an unknown currency cannot be matched to an invoice: the invoice list would be
  // every currency at once and the applying amount would carry no unit. Refuse instead.
  const creditCurrency = currencyCode(credit.currency);
  const selectableInvoices = creditCurrency ? (invoices.data?.items ?? []).filter(isEligibleCreditInvoice) : [];
  const amount = Number(amountText);
  const amountIsValid =
    remainingAmount !== null && Number.isFinite(amount) && amount > 0 && amount <= remainingAmount;
  const selectedInvoice = selectableInvoices.find((invoice) => invoice.document_id === documentId);
  const canGoBack = offset > 0;
  const canGoForward = Boolean(invoices.data && offset + invoices.data.limit < invoices.data.total);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!creditCurrency || !selectedInvoice || !amountIsValid || apply.isPending || submitted.current) return;
    submitted.current = true;
    apply.mutate(
      { creditId: credit.id, document_id: selectedInvoice.document_id, amount },
      { onSuccess: onClose, onError: () => { submitted.current = false; } },
    );
  }

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !apply.isPending) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content className={styles.content} onEscapeKeyDown={(event) => { if (apply.isPending) event.preventDefault(); }}>
          <header className={styles.header}>
            <div>
              <Dialog.Title className={styles.title}>Apply vendor credit</Dialog.Title>
              <Dialog.Description className={styles.description}>
                {credit.credit_number || "Credit note"} • Available Balance: <strong>{formatAmount(remainingAmount, credit.currency)}</strong>
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className={styles.iconButton} aria-label="Close dialog" disabled={apply.isPending}>
                <X size={18} aria-hidden="true" />
              </button>
            </Dialog.Close>
          </header>

          <form onSubmit={submit} className={styles.form}>
            {(invoices.data?.total ?? 0) > pageSize ? (
              <label className={styles.field}>
                <span>Find an invoice</span>
                <input
                  type="search"
                  value={search}
                  onChange={(event) => { setSearch(event.target.value); setOffset(0); setDocumentId(""); }}
                  placeholder="Invoice number"
                  autoComplete="off"
                />
              </label>
            ) : null}

            <div className={styles.field}>
              <label htmlFor="vendor-credit-invoice"><span>Target Invoice</span></label>
              <div className={styles.selectWrap}>
                <select id="vendor-credit-invoice" required value={documentId} onChange={(event) => setDocumentId(event.target.value)} disabled={invoices.isLoading || selectableInvoices.length === 0}>
                  <option value="">Select an invoice</option>
                  {selectableInvoices.map((invoice) => (
                    <option key={invoice.document_id} value={invoice.document_id}>
                      {invoice.invoice_number || "Invoice"} — {formatAmount(invoice.amount, invoice.currency)} ({invoice.ap_status ? invoice.ap_status.replaceAll("_", " ") : invoice.status.replaceAll("_", " ")})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {invoices.isLoading ? <p className={styles.state} role="status">Loading invoices…</p> : null}
            {!creditCurrency ? <p className={styles.error} role="alert">This credit did not return a currency, so it cannot be applied to an invoice here.</p> : null}
            {creditCurrency && remainingAmount === null ? <p className={styles.error} role="alert">This credit’s remaining balance could not be read, so no amount can be applied.</p> : null}
            {invoices.isError ? (
              <div className={styles.error} role="alert">
                <span>{getErrorMessage(invoices.error, "Could not load invoices.")}</span>
                <button type="button" className={styles.textButton} onClick={() => void invoices.refetch()}>Retry</button>
              </div>
            ) : null}
            {!invoices.isLoading && !invoices.isError && selectableInvoices.length === 0 ? (
              <p className={styles.state}>No eligible invoices on this page in {credit.currency}.</p>
            ) : null}

            {invoices.data && invoices.data.total > pageSize ? (
              <div className={styles.pagination}>
                <span>Invoices {offset + 1}–{Math.min(offset + invoices.data.items.length, invoices.data.total)} of {invoices.data.total}</span>
                <div className={styles.pageButtons}>
                  <button type="button" className={styles.secondaryButton} onClick={() => { setOffset(Math.max(0, offset - pageSize)); setDocumentId(""); }} disabled={!canGoBack || invoices.isFetching}>Previous</button>
                  <button type="button" className={styles.secondaryButton} onClick={() => { setOffset(offset + pageSize); setDocumentId(""); }} disabled={!canGoForward || invoices.isFetching}>Next</button>
                </div>
              </div>
            ) : null}

            <label className={styles.field}>
              <span className={styles.srOnly}>Amount to apply ({credit.currency})</span>
              <span aria-hidden="true">Amount to Apply</span>
              <div className={styles.amountWrap}>
                <input
                  type="number"
                  inputMode="decimal"
                  aria-label={`Amount to apply (${credit.currency})`}
                  min="0.01"
                  max={remainingAmount !== null ? remainingAmount : undefined}
                  step="0.01"
                  required
                  value={amountText}
                  onChange={(event) => setAmountText(event.target.value)}
                />
                <span className={styles.currencyBadge}>{creditCurrency || "Currency not returned"}</span>
              </div>
            </label>
            <p className={styles.maxHint}>Max applicable: {formatAmount(remainingAmount, credit.currency)}</p>
            <p className={styles.note}>The server checks the bill’s current balance and eligibility before applying the credit.</p>
            {apply.isError ? <p className={styles.error} role="alert">{getErrorMessage(apply.error, "Could not apply this credit.")}</p> : null}
            <footer className={styles.footer}>
              <Dialog.Close asChild>
                <button type="button" className={styles.secondaryButton} disabled={apply.isPending}>Cancel</button>
              </Dialog.Close>
              <button type="submit" className={styles.primaryButton} disabled={!creditCurrency || !selectedInvoice || !amountIsValid || apply.isPending || invoices.isLoading}>
                {apply.isPending ? "Applying…" : "Apply credit"}
              </button>
            </footer>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function CancelCreditDialog({ vendorId, credit, onClose }: { vendorId: string; credit: VendorCredit; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const submitted = useRef(false);
  const cancel = useCancelVendorCredit(vendorId);
  const trimmedReason = reason.trim();
  const remaining = readableAmount(credit.remaining_amount);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // A cancellation voids the whole remaining balance; that amount must have been readable.
    if (remaining === null || trimmedReason.length < 3 || cancel.isPending || submitted.current) return;
    submitted.current = true;
    cancel.mutate({ creditId: credit.id, reason: trimmedReason }, { onSuccess: onClose, onError: () => { submitted.current = false; } });
  }

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !cancel.isPending) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content className={`${styles.content} ${styles.cancelContent}`} onEscapeKeyDown={(event) => { if (cancel.isPending) event.preventDefault(); }}>
          <header className={styles.header}>
            <div>
              <Dialog.Title className={styles.title}>Cancel vendor credit</Dialog.Title>
              <Dialog.Description className={styles.description}>
                {credit.credit_number || "Credit note"} • Remaining Balance: <strong>{remaining === null ? "amount not returned" : formatAmount(remaining, credit.currency)}</strong>
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className={styles.iconButton} aria-label="Close dialog" disabled={cancel.isPending}>
                <X size={18} aria-hidden="true" />
              </button>
            </Dialog.Close>
          </header>

          <form onSubmit={submit} className={styles.form}>
            <div className={styles.warningBanner} role="note">
              <span className={styles.warningIcon} aria-hidden="true">!</span>
              <p>Cancelling this credit will void the remaining {remaining === null ? "balance, which could not be read" : formatAmount(remaining, credit.currency)} balance and record an audited event. This action cannot be undone.</p>
            </div>
            <label className={styles.field}>
              <span aria-hidden="true">Cancellation Reason <span className={styles.required}>*</span></span>
              <span className={styles.srOnly}>Reason</span>
              <textarea aria-label="Reason" required minLength={3} maxLength={500} rows={3} placeholder="Credit memo superseded by revised vendor statement." value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
            {cancel.isError ? <p className={styles.error} role="alert">{getErrorMessage(cancel.error, "Could not cancel this credit.")}</p> : null}
            <footer className={styles.footer}>
              <Dialog.Close asChild>
                <button type="button" className={styles.secondaryButton} disabled={cancel.isPending}>Keep Credit</button>
              </Dialog.Close>
              <button type="submit" className={styles.dangerButton} disabled={remaining === null || trimmedReason.length < 3 || cancel.isPending}>
                {cancel.isPending ? "Cancelling…" : "Cancel credit"}
              </button>
            </footer>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function isEligibleCreditInvoice(invoice: APInvoiceRow) {
  // These AP states are explicitly rejected by the backend credit application service.
  return !INACTIVE_CREDIT_INVOICE_STATUSES.has((invoice.ap_status ?? "").toLowerCase());
}

/** A three-letter currency the workspace returned, or "". Never a default. */
function currencyCode(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

/** A readable amount, or null. A missing or malformed value is unknown, never zero. */
function readableAmount(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(String(value).trim());
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Formats an amount in the currency that was returned. An unknown currency is shown without a
 * symbol and labelled; an unreadable amount is stated as such instead of printing NaN or 0.
 */
function formatAmount(amount: unknown, currency: unknown): string {
  const value = readableAmount(amount);
  if (value === null) return "amount not returned";
  const code = currencyCode(currency);
  if (!code) return `${value.toLocaleString()} (currency not returned)`;
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: code }).format(value);
  } catch {
    return `${code} ${value.toLocaleString()}`;
  }
}
