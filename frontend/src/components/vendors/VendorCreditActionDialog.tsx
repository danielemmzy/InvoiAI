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
  const remainingAmount = Number(credit.remaining_amount);
  const selectableInvoices = (invoices.data?.items ?? []).filter(isEligibleCreditInvoice);
  const amount = Number(amountText);
  const amountIsValid = Number.isFinite(amount) && amount > 0 && amount <= remainingAmount;
  const selectedInvoice = selectableInvoices.find((invoice) => invoice.document_id === documentId);
  const canGoBack = offset > 0;
  const canGoForward = Boolean(invoices.data && offset + invoices.data.limit < invoices.data.total);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedInvoice || !amountIsValid || apply.isPending || submitted.current) return;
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
                {credit.credit_number || "Credit note"} · {formatMoney(remainingAmount, credit.currency)} available
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className={styles.iconButton} aria-label="Close dialog" disabled={apply.isPending}>
                <X size={18} aria-hidden="true" />
              </button>
            </Dialog.Close>
          </header>

          <form onSubmit={submit} className={styles.form}>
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

            <label className={styles.field}>
              <span>Invoice</span>
              <select required value={documentId} onChange={(event) => setDocumentId(event.target.value)} disabled={invoices.isLoading || selectableInvoices.length === 0}>
                <option value="">Select an invoice</option>
                {selectableInvoices.map((invoice) => (
                  <option key={invoice.document_id} value={invoice.document_id}>
                    {invoice.invoice_number || "Invoice"} · total {formatMoney(invoice.amount, invoice.currency)} · {invoice.status.replaceAll("_", " ")}
                  </option>
                ))}
              </select>
            </label>

            {invoices.isLoading ? <p className={styles.state} role="status">Loading invoices…</p> : null}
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
              <span>Amount to apply ({credit.currency})</span>
              <input
                type="number"
                inputMode="decimal"
                min="0.01"
                max={Number.isFinite(remainingAmount) ? remainingAmount : undefined}
                step="0.01"
                required
                value={amountText}
                onChange={(event) => setAmountText(event.target.value)}
              />
            </label>
            <p className={styles.note}>The server checks the bill’s current balance and eligibility before applying the credit.</p>
            {apply.isError ? <p className={styles.error} role="alert">{getErrorMessage(apply.error, "Could not apply this credit.")}</p> : null}
            <footer className={styles.footer}>
              <Dialog.Close asChild>
                <button type="button" className={styles.secondaryButton} disabled={apply.isPending}>Close</button>
              </Dialog.Close>
              <button type="submit" className={styles.primaryButton} disabled={!selectedInvoice || !amountIsValid || apply.isPending || invoices.isLoading}>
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

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (trimmedReason.length < 3 || cancel.isPending || submitted.current) return;
    submitted.current = true;
    cancel.mutate({ creditId: credit.id, reason: trimmedReason }, { onSuccess: onClose, onError: () => { submitted.current = false; } });
  }

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !cancel.isPending) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content className={styles.content} onEscapeKeyDown={(event) => { if (cancel.isPending) event.preventDefault(); }}>
          <header className={styles.header}>
            <div>
              <Dialog.Title className={styles.title}>Cancel vendor credit</Dialog.Title>
              <Dialog.Description className={styles.description}>
                Cancel unused credit {credit.credit_number || "credit note"} for {formatMoney(Number(credit.remaining_amount), credit.currency)}.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className={styles.iconButton} aria-label="Close dialog" disabled={cancel.isPending}>
                <X size={18} aria-hidden="true" />
              </button>
            </Dialog.Close>
          </header>

          <form onSubmit={submit} className={styles.form}>
            <label className={styles.field}>
              <span>Reason</span>
              <textarea required minLength={3} maxLength={500} rows={4} value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
            {cancel.isError ? <p className={styles.error} role="alert">{getErrorMessage(cancel.error, "Could not cancel this credit.")}</p> : null}
            <footer className={styles.footer}>
              <Dialog.Close asChild>
                <button type="button" className={styles.secondaryButton} disabled={cancel.isPending}>Keep credit</button>
              </Dialog.Close>
              <button type="submit" className={styles.dangerButton} disabled={trimmedReason.length < 3 || cancel.isPending}>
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

function formatMoney(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString()}`;
  }
}
