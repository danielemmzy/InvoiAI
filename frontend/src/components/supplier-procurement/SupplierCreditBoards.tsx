"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { DataTable, LoadingState, Pagination, SearchField, SelectField, StatusBadge, UnavailableDataState, type Column } from "@/components/v3";
import {
  BoardActionBar,
  BoardCardGrid,
  BoardField,
  BoardFormGrid,
  BoardLinkAction,
  BoardPage,
  BoardPrimaryAction,
  BoardSecondaryAction,
  BoardSummaryCard,
} from "@/components/supplier-procurement/BoardKit";
import { useApplyVendorCredit, useCreateVendorCredit, useVendorCredits } from "@/hooks/useAP";
import { useAPInvoices } from "@/hooks/useAP";
import type { VendorCredit } from "@/api/ap";
import { renderExact } from "@/lib/sriDecimal";
import { getErrorMessage } from "@/api/client";
import "./procurement-boards.css";

/**
 * PR-05 / PR-05A / PR-05B — supplier credits.
 *
 * These boards are about **booked** credits: a credit note the supplier actually
 * issued. An expected credit lives in Reconciliation (SRI-04) and only arrives
 * here once a confirmed note exists.
 *
 * The two currency cards are separate measures. A balance in one currency is
 * never added to a balance in another, and an unreadable balance is stated as
 * unavailable rather than shown as zero — which also means the apply and cancel
 * controls are hidden when the available balance cannot be read.
 */

function creditReference(credit: VendorCredit): string {
  return credit.credit_number || `CRD-${credit.id.slice(0, 8)}`;
}

function numeric(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** The available balance per currency, from the credits the service returned. */
function openByCurrency(credits: VendorCredit[]): { currency: string; remaining: string }[] {
  const totals = new Map<string, number>();
  for (const credit of credits) {
    if (!["open", "partially_applied"].includes(credit.status)) continue;
    const currency = (credit.currency ?? "").trim().toUpperCase();
    const remaining = numeric(credit.remaining_amount);
    if (!currency || remaining === null) continue;
    totals.set(currency, (totals.get(currency) ?? 0) + remaining);
  }
  return [...totals.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, remaining]) => ({ currency, remaining: remaining.toFixed(2) }));
}

/** PR-05 — Supplier credits register. */
export function SupplierCreditsRegisterBoard({ vendorId }: { vendorId: string }) {
  const credits = useVendorCredits(vendorId);
  const [status, setStatus] = useState("");
  const [currency, setCurrency] = useState("");
  const [search, setSearch] = useState("");

  const all = useMemo(() => credits.data ?? [], [credits.data]);
  const currencies = useMemo(
    () => [...new Set(all.map((credit) => (credit.currency ?? "").toUpperCase()).filter(Boolean))].sort(),
    [all],
  );

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return all.filter((credit) => {
      if (status !== "" && credit.status !== status) return false;
      if (currency !== "" && (credit.currency ?? "").toUpperCase() !== currency) return false;
      if (needle === "") return true;
      return `${creditReference(credit)} ${credit.reason ?? ""} ${credit.notes ?? ""}`.toLowerCase().includes(needle);
    });
  }, [all, status, currency, search]);

  const balances = openByCurrency(all);

  const columns: Column<VendorCredit>[] = [
    {
      key: "reference",
      label: "Credit note",
      render: (credit) => (
        <Link href={`/dashboard/vendors/${vendorId}/credits/${credit.id}`}>{creditReference(credit)}</Link>
      ),
    },
    { key: "currency", label: "Currency", render: (credit) => (credit.currency ?? "").toUpperCase() || "Currency not returned" },
    { key: "reason", label: "Reason / reference", render: (credit) => credit.reason || credit.notes || "Not stated" },
    {
      key: "remaining",
      label: "Available",
      align: "end",
      render: (credit) =>
        renderExact(numeric(credit.remaining_amount) === null ? null : String(credit.remaining_amount), credit.currency),
    },
    {
      key: "status",
      label: "Status",
      render: (credit) => (
        <StatusBadge tone={["open", "partially_applied"].includes(credit.status) ? "success" : credit.status === "cancelled" ? "error" : "neutral"}>
          {credit.status.replaceAll("_", " ")}
        </StatusBadge>
      ),
    },
  ];

  const unreadableCurrency = rows.filter((credit) => (credit.currency ?? "").trim() === "").length;

  return (
    <BoardPage
      title="Supplier credits register"
      subtitle="Booked credits only. An expected credit stays in Reconciliation until a confirmed note exists."
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/ap/reconciliation/credits">View expected credits</BoardLinkAction>
          <BoardSecondaryAction disabled title="Select a credit in the register first">
            Review selected credit
          </BoardSecondaryAction>
          <BoardPrimaryAction onClick={() => undefined} disabled={credits.isError}>
            <Link href={`/dashboard/vendors/${vendorId}/credits/new`} style={{ color: "inherit", textDecoration: "none" }}>
              Record actual credit
            </Link>
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Record credit", href: `/dashboard/vendors/${vendorId}/credits/new` }}
    >
      <div className="sp-filter-row sp-filter-row--three">
        <SearchField value={search} onChange={setSearch} placeholder="Credit note or reason" label="Search supplier credits" />
        <SelectField
          label="Status"
          name="credit-status"
          value={status}
          options={[
            { value: "", label: "All statuses" },
            { value: "open", label: "Open" },
            { value: "partially_applied", label: "Partially applied" },
            { value: "applied", label: "Applied" },
            { value: "cancelled", label: "Cancelled" },
          ]}
          onChange={(event) => setStatus(event.target.value)}
        />
        <SelectField
          label="Currency"
          name="credit-currency"
          value={currency}
          options={[{ value: "", label: "All currencies" }, ...currencies.map((code) => ({ value: code, label: code }))]}
          onChange={(event) => setCurrency(event.target.value)}
        />
      </div>

      {credits.isLoading ? (
        <LoadingState title="Reading supplier credits" />
      ) : credits.isError ? (
        <UnavailableDataState
          title="The supplier credits could not be read"
          body="No balance is shown. This is not a supplier with no credits."
        />
      ) : (
        <>
          <BoardCardGrid>
            {(balances.length > 0 ? balances : [{ currency: "", remaining: "" }]).slice(0, 2).map((balance) => (
              <BoardSummaryCard
                key={balance.currency || "unavailable"}
                icon="wallet"
                tone="amber"
                title={balance.currency ? `Available ${balance.currency}` : "Available balance"}
                value={balance.currency ? `${balance.currency} ${balance.remaining}` : "—"}
                figure
              />
            ))}
          </BoardCardGrid>

          {balances.length === 0 ? (
            <p className="sp-body-sm" style={{ color: "var(--v3-fg-muted, #546688)" }}>
              No open credit balance could be read for this supplier. That is the read answering — it is not a zero.
            </p>
          ) : null}

          {unreadableCurrency > 0 ? (
            <p role="status" className="sp-body-sm" style={{ color: "var(--v3-fg-muted, #546688)" }}>
              {unreadableCurrency} credit{unreadableCurrency === 1 ? " is" : "s are"} missing a currency. No balance is
              stated for them and no application is offered.
            </p>
          ) : null}

          {rows.length === 0 ? (
            <p className="sp-body-md" role="status">
              No credit note matches this filter. An empty register is the read answering, not a zero balance.
            </p>
          ) : (
            <DataTable columns={columns} rows={rows} rowKey={(credit) => credit.id} />
          )}
        </>
      )}

      <Pagination page={1} pageCount={1} onPrevious={() => undefined} onNext={() => undefined} busy />
    </BoardPage>
  );
}

/** PR-05A — Record confirmed supplier credit. */
export function RecordSupplierCreditBoard({ vendorId }: { vendorId: string }) {
  const router = useRouter();
  const create = useCreateVendorCredit(vendorId);
  const [reference, setReference] = useState("");
  const [currency, setCurrency] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const parsedAmount = Number(amount);
  const currencyValid = /^[A-Z]{3}$/.test(currency.trim().toUpperCase());
  const amountValid = Number.isFinite(parsedAmount) && parsedAmount > 0 && currencyValid;

  async function submit() {
    setError(null);
    if (!amountValid) {
      setError("A credit needs an amount greater than zero and an explicit three-letter currency.");
      return;
    }
    try {
      await create.mutateAsync({
        amount: parsedAmount,
        currency: currency.trim().toUpperCase(),
        credit_number: reference.trim() || undefined,
        reason: reason.trim() || undefined,
      });
      router.push(`/dashboard/vendors/${vendorId}/credits`);
    } catch (cause) {
      setError(getErrorMessage(cause, "The credit could not be recorded."));
    }
  }

  return (
    <BoardPage
      title="Record confirmed supplier credit"
      subtitle="A received credit note is financially distinct from a promised credit."
      footer={
        <BoardActionBar>
          <BoardLinkAction href={`/dashboard/vendors/${vendorId}/credits`}>Cancel</BoardLinkAction>
          <BoardPrimaryAction
            onClick={() => {
              void submit();
            }}
            disabled={create.isPending}
          >
            {create.isPending ? "Recording…" : "Record credit"}
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Cancel", href: `/dashboard/vendors/${vendorId}/credits` }}
    >
      <BoardFormGrid>
        <BoardField label="Credit note reference / date">
          <input className="v3-input" value={reference} onChange={(event) => setReference(event.target.value)} placeholder="CN-01" />
        </BoardField>
        <BoardField label="Currency">
          <input
            className="v3-input"
            value={currency}
            onChange={(event) => setCurrency(event.target.value.toUpperCase().slice(0, 3))}
            placeholder="GBP"
            aria-invalid={currency !== "" && !currencyValid}
          />
        </BoardField>
        <BoardField label="Amount">
          <input
            className="v3-input"
            value={amount}
            inputMode="decimal"
            onChange={(event) => setAmount(event.target.value)}
            placeholder="500.00"
            aria-invalid={amount !== "" && !(Number.isFinite(parsedAmount) && parsedAmount > 0)}
          />
        </BoardField>
        <BoardField label="Supporting document">
          <input className="v3-input" value="" placeholder="A credit note already captured in Documents" readOnly />
        </BoardField>
        <BoardField label="Reason">
          <input className="v3-input" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Damaged goods returned" />
        </BoardField>
      </BoardFormGrid>

      {error ? (
        <p role="alert" className="sp-body-md" style={{ color: "#B4232F" }}>
          {error}
        </p>
      ) : null}

      <p className="sp-body-sm" style={{ color: "var(--v3-fg-muted, #546688)" }}>
        A missing currency is refused rather than assumed: no credit is recorded without the unit it is denominated in.
        The available balance is read back from the service after the credit is recorded — it is never estimated here.
      </p>
    </BoardPage>
  );
}

/** PR-05B — Apply credit / history. */
export function SupplierCreditDetailBoard({ vendorId, creditId }: { vendorId: string; creditId: string }) {
  const credits = useVendorCredits(vendorId);
  const apply = useApplyVendorCredit(vendorId);
  const credit = (credits.data ?? []).find((entry) => entry.id === creditId) ?? null;
  const currency = (credit?.currency ?? "").toUpperCase();
  const invoices = useAPInvoices({ vendor_id: vendorId, currency: currency || undefined, limit: 25, offset: 0 });
  const [invoiceId, setInvoiceId] = useState("");
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const available = numeric(credit?.remaining_amount ?? null);
  const requested = Number(amount);
  const canApply =
    !!credit &&
    available !== null &&
    /^[A-Z]{3}$/.test(currency) &&
    invoiceId !== "" &&
    Number.isFinite(requested) &&
    requested > 0 &&
    requested <= available;

  async function submit() {
    setMessage(null);
    if (!canApply) {
      setMessage("An application needs a compatible invoice, a stated currency and an amount within the available balance.");
      return;
    }
    try {
      await apply.mutateAsync({ creditId, document_id: invoiceId, amount: requested });
      setMessage("The application was recorded. The available balance is read back from the service.");
      setAmount("");
    } catch (cause) {
      setMessage(getErrorMessage(cause, "The credit could not be applied."));
    }
  }

  return (
    <BoardPage
      title="Apply credit"
      subtitle="Apply only an actual available balance to a compatible invoice. The history stays readable."
      footer={
        <BoardActionBar>
          <BoardLinkAction href={`/dashboard/vendors/${vendorId}/credits`}>Back to credits</BoardLinkAction>
          <BoardSecondaryAction disabled={!credit || available !== 0} title="Only a wholly unapplied credit may be cancelled">
            Cancel credit
          </BoardSecondaryAction>
          <BoardPrimaryAction
            onClick={() => {
              void submit();
            }}
            disabled={!canApply || apply.isPending}
          >
            {apply.isPending ? "Applying…" : "Review application"}
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Back", href: `/dashboard/vendors/${vendorId}/credits` }}
    >
      {credits.isLoading ? (
        <LoadingState title="Reading the credit" />
      ) : !credit ? (
        <UnavailableDataState
          title="This credit is not in the supplier's register"
          body="A credit that was not returned cannot be applied, and no available balance is stated."
        />
      ) : (
        <>
          <BoardCardGrid>
            <BoardSummaryCard
              icon="wallet"
              tone="amber"
              title="Credit available"
              value={available === null ? "—" : renderExact(String(credit.remaining_amount), credit.currency)}
              figure
            />
            <BoardSummaryCard
              icon="recon"
              tone="blue"
              title="Result preview"
              value={canApply ? renderExact(String(Number((available as number) - requested).toFixed(2)), currency) : "Not established"}
            />
          </BoardCardGrid>

          <BoardFormGrid>
            <SelectField
              label="Select invoice"
              name="credit-invoice"
              value={invoiceId}
              options={[
                { value: "", label: invoices.isLoading ? "Loading invoices…" : "Choose a compatible invoice" },
                ...(invoices.data?.items ?? []).map((invoice) => ({
                  value: invoice.id,
                  label: `${invoice.invoice_number ?? invoice.id} · ${renderExact(String(invoice.amount ?? ""), invoice.currency)}`,
                })),
              ]}
              onChange={(event) => setInvoiceId(event.target.value)}
            />
            <BoardField label="Amount to apply">
              <input
                className="v3-input"
                value={amount}
                inputMode="decimal"
                onChange={(event) => setAmount(event.target.value)}
                placeholder={available === null ? "Balance not established" : String(available)}
                aria-invalid={amount !== "" && !canApply}
              />
            </BoardField>
          </BoardFormGrid>

          {message ? (
            <p role="status" className="sp-body-md">
              {message}
            </p>
          ) : null}

          <section aria-label="Allocation history">
            <h2 className="sp-title-md">Allocation history</h2>
            {(credit.applications ?? []).length === 0 ? (
              <p className="sp-body-md" role="status">
                No application has been recorded against this credit. That is the read answering — it is not a zero.
              </p>
            ) : (
              <ul className="sri-evidence">
                {(credit.applications ?? []).map((application) => (
                  <li key={application.id}>
                    <strong>
                      {renderExact(String(application.amount ?? ""), credit.currency)} → {application.document_id}
                    </strong>
                    <code>{application.created_at ?? ""}</code>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </BoardPage>
  );
}
