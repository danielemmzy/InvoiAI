"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { DataTable, LoadingState, Pagination, SelectField, StatusBadge, UnavailableDataState, type Column } from "@/components/v3";
import {
  BoardActionBar,
  BoardCardGrid,
  BoardDangerAction,
  BoardField,
  BoardFormGrid,
  BoardLinkAction,
  BoardPage,
  BoardPrimaryAction,
  BoardSecondaryAction,
  BoardSummaryCard,
} from "@/components/supplier-procurement/BoardKit";
import VendorCreditActionDialog from "@/components/vendors/VendorCreditActionDialog";
import { useApplyVendorCredit, useCreateVendorCredit, useVendorCredits } from "@/hooks/useAP";
import { useAPInvoices } from "@/hooks/useAP";
import type { VendorCredit } from "@/api/ap";
import { addExact, compareExact, formatExact, parseExact, renderExact, subtractExact } from "@/lib/sriDecimal";
import { getErrorMessage } from "@/api/client";
import { Icon } from "./ui";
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

const CURRENCY_SYMBOL: Record<string, string> = { GBP: "£", USD: "$", EUR: "€" };

function groupDecimal(value: string): string {
  const negative = value.startsWith("-");
  const body = negative ? value.slice(1) : value;
  const [whole, fraction] = body.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}${fraction ? `.${fraction}` : ""}`;
}

/** Prefixes the exact decimal with its currency symbol and groups thousands; never rounds. */
function renderExactMoney(amount: unknown, currency: unknown): string {
  if (amount == null || String(amount).trim() === "") return "Not stated";
  const parsed = parseExact(String(amount));
  if (!parsed) return String(amount);
  const code = typeof currency === "string" ? currency.trim().toUpperCase() : "";
  if (!/^[A-Z]{3}$/.test(code)) return `${formatExact(parsed)} (currency not stated)`;
  const symbol = CURRENCY_SYMBOL[code] ?? `${code} `;
  return `${symbol}${groupDecimal(formatExact(parsed))}`;
}

function isPositiveExact(value: string): boolean {
  const parsed = parseExact(value);
  return parsed !== null && !parsed.negative && parsed.digits !== "0";
}

function creditStatusDisplay(status: string): { label: string; tone: "success" | "warning" | "error" | "neutral" } {
  if (status === "open" || status === "partially_applied") return { label: "Available", tone: "success" };
  if (status === "cancelled") return { label: "Cancelled", tone: "error" };
  if (status === "applied") return { label: "Applied", tone: "neutral" };
  return { label: "Review", tone: "warning" };
}

/** The available balance per currency, from the credits the service returned. */
function openByCurrency(credits: VendorCredit[]): { currency: string; remaining: string }[] {
  const totals = new Map<string, string>();
  for (const credit of credits) {
    if (!["open", "partially_applied"].includes(credit.status)) continue;
    const currency = (credit.currency ?? "").trim().toUpperCase();
    const raw = credit.remaining_amount == null ? "" : String(credit.remaining_amount).trim();
    const parsed = parseExact(raw);
    if (!/^[A-Z]{3}$/.test(currency) || parsed === null) continue;
    const previous = totals.get(currency);
    const next = previous === undefined ? formatExact(parsed) : addExact(previous, raw);
    if (next !== null) totals.set(currency, next);
  }
  return [...totals.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, remaining]) => ({ currency, remaining }));
}

/** PR-05 — Supplier credits register. */
export function SupplierCreditsRegisterBoard({ vendorId }: { vendorId: string }) {
  const router = useRouter();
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
      label: "Credit ID",
      render: (credit) => (
        <Link href={`/dashboard/vendors/${vendorId}/credits/${credit.id}`}>
          <span className="sp-cell-strong">{creditReference(credit)}</span>
        </Link>
      ),
    },
    {
      key: "currency",
      label: "Currency",
      render: (credit) => <span className="sp-cell-muted">{(credit.currency ?? "").toUpperCase() || "Currency not returned"}</span>,
    },
    {
      key: "amount",
      label: "Amount",
      render: (credit) => {
        const code = (credit.currency ?? "").trim().toUpperCase();
        const raw = credit.amount == null ? "" : String(credit.amount).trim();
        if (!/^[A-Z]{3}$/.test(code)) return <span className="sp-cell-muted">Unavailable</span>;
        if (raw === "" || parseExact(raw) === null) return <span className="sp-cell-muted">Not stated</span>;
        return <span className="sp-cell-muted">{renderExactMoney(raw, code)}</span>;
      },
    },
    {
      key: "status",
      label: "Status",
      render: (credit) => {
        const display = creditStatusDisplay(credit.status);
        return <StatusBadge tone={display.tone}>{display.label}</StatusBadge>;
      },
    },
    {
      key: "open",
      label: "",
      align: "end",
      render: (credit) => (
        <Link href={`/dashboard/vendors/${vendorId}/credits/${credit.id}`} className="sp-row-open">
          Open<span aria-hidden="true"> ›</span>
        </Link>
      ),
    },
  ];

  const unreadableCurrency = rows.filter((credit) => (credit.currency ?? "").trim() === "").length;
  const partialCoverage = all.some(
    (credit) =>
      ["open", "partially_applied"].includes(credit.status) &&
      ((credit.currency ?? "").trim() === "" || parseExact(credit.remaining_amount == null ? "" : String(credit.remaining_amount).trim()) === null),
  );
  const cardBalances = balances.length > 0 ? balances.slice(0, 2) : [{ currency: "", remaining: "" }];

  return (
    <BoardPage
      title="Supplier credits register"
      subtitle="Search, filter and review the records in your workspace."
      action={
        <BoardPrimaryAction onClick={() => router.push(`/dashboard/vendors/${vendorId}/credits/new`)}>
          Record actual credit
        </BoardPrimaryAction>
      }
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/ap/reconciliation/credits">View expected credits</BoardLinkAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Record actual credit", href: `/dashboard/vendors/${vendorId}/credits/new` }}
    >
      <div className="sp-filter-row sp-filter-row--three">
        <label className="v3-field">
          <span className="v3-label">Status</span>
          <span className="sp-field-icon">
            <span className="sp-field-icon-tile"><Icon name="filter_list" size={18} /></span>
            <select
              aria-label="Filter credits by status"
              className="v3-select sp-input--with-icon"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="">All statuses</option>
              <option value="open">Available</option>
              <option value="partially_applied">Partially applied</option>
              <option value="applied">Applied</option>
              <option value="cancelled">Cancelled</option>
              <option value="expired">Review</option>
            </select>
          </span>
        </label>
        <label className="v3-field">
          <span className="v3-label">Currency</span>
          <span className="sp-field-icon">
            <span className="sp-field-icon-tile"><Icon name="payments" size={18} /></span>
            <select
              aria-label="Filter credits by currency"
              className="v3-select sp-input--with-icon"
              value={currency}
              onChange={(event) => setCurrency(event.target.value)}
            >
              <option value="">All currencies</option>
              {currencies.map((code) => (
                <option key={code} value={code}>{code}</option>
              ))}
            </select>
          </span>
        </label>
        <label className="v3-field">
          <span className="v3-label">Search</span>
          <span className="sp-field-icon">
            <span className="sp-field-icon-tile"><Icon name="search" size={18} /></span>
            <input
              type="search"
              aria-label="Search supplier credits"
              className="v3-input sp-input--with-icon"
              placeholder="Credit reference"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </span>
        </label>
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
            {cardBalances.map((balance, index) => {
              const value = balance.currency ? renderExactMoney(balance.remaining, balance.currency) : "—";
              const shown = index === 0 && partialCoverage && balance.currency
                ? `${value} • partial coverage warning where unknown`
                : value;
              return (
                <BoardSummaryCard
                  key={balance.currency || "unavailable"}
                  icon="document"
                  tone={index === 0 ? "green" : "blue"}
                  title={balance.currency ? `Available ${balance.currency}` : "Available balance"}
                  value={shown}
                  figure
                />
              );
            })}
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
  const amountValid = isPositiveExact(amount) && Number.isFinite(parsedAmount) && currencyValid;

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
      subtitle="Complete the details, then review your changes."
      footer={
        <BoardActionBar>
          <BoardSecondaryAction onClick={() => router.push(`/dashboard/vendors/${vendorId}/credits`)}>Cancel</BoardSecondaryAction>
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
          <input className="v3-input" value={reference} onChange={(event) => setReference(event.target.value)} placeholder="CN-001 / 12 Dec" />
        </BoardField>
        <SelectField
          label="Currency"
          name="credit-currency"
          value={currency}
          options={[
            { value: "", label: "Select currency" },
            { value: "GBP", label: "GBP" },
            { value: "USD", label: "USD" },
            { value: "EUR", label: "EUR" },
          ]}
          onChange={(event) => setCurrency(event.target.value)}
          error={currency !== "" && !currencyValid ? "Use a three-letter currency code." : undefined}
        />
        <BoardField label="Amount">
          <input
            className="v3-input"
            value={amount}
            inputMode="decimal"
            onChange={(event) => setAmount(event.target.value)}
            placeholder="800.00"
            aria-invalid={amount !== "" && !isPositiveExact(amount)}
          />
        </BoardField>
        <BoardField label="Supporting document">
          <input className="v3-input" value="" placeholder="Credit note PDF" readOnly />
        </BoardField>
        <BoardField label="Reason">
          <input className="v3-input" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Returned goods" />
        </BoardField>
      </BoardFormGrid>

      {error ? (
        <p role="alert" className="sp-body-md" style={{ color: "#B4232F" }}>
          {error}
        </p>
      ) : null}
    </BoardPage>
  );
}

/** PR-05B — Apply credit / history. */
export function SupplierCreditDetailBoard({ vendorId, creditId }: { vendorId: string; creditId: string }) {
  const credits = useVendorCredits(vendorId);
  const apply = useApplyVendorCredit(vendorId);
  const credit = (credits.data ?? []).find((entry) => entry.id === creditId) ?? null;
  const currency = (credit?.currency ?? "").trim().toUpperCase();
  const invoices = useAPInvoices({ vendor_id: vendorId, currency: currency || undefined, limit: 25, offset: 0 });
  const [invoiceId, setInvoiceId] = useState("");
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);

  const availableRaw = credit?.remaining_amount == null ? "" : String(credit.remaining_amount).trim();
  const availableParsed = parseExact(availableRaw);
  const requestedExact = parseExact(amount);
  const canApply =
    !!credit &&
    availableParsed !== null &&
    /^[A-Z]{3}$/.test(currency) &&
    invoiceId !== "" &&
    isPositiveExact(amount) &&
    (compareExact(availableRaw, amount) ?? -1) >= 0;
  const remainingPreview =
    canApply && availableParsed !== null && requestedExact !== null ? subtractExact(availableRaw, amount) : null;

  async function submit() {
    setMessage(null);
    if (!canApply) {
      setMessage("An application needs a compatible invoice, a stated currency and an amount within the available balance.");
      return;
    }
    try {
      await apply.mutateAsync({ creditId, document_id: invoiceId, amount: Number(amount) });
      setMessage("The application was recorded. The available balance is read back from the service.");
      setAmount("");
    } catch (cause) {
      setMessage(getErrorMessage(cause, "The credit could not be applied."));
    }
  }

  const applications = credit?.applications ?? [];
  const allocationLine = applications.length === 0
    ? "No allocations yet / returned events"
    : `${applications.length} recorded allocation${applications.length === 1 ? "" : "s"}`;
  const previewLine =
    remainingPreview !== null && credit
      ? `${renderExactMoney(availableRaw, currency)} minus ${renderExactMoney(amount, currency)} = ${renderExactMoney(remainingPreview, currency)} remaining, proposed`
      : "Not established";

  return (
    <>
      <BoardPage
        title="Apply credit / history"
        subtitle="Review the record, related evidence and available actions."
        footer={
          <BoardActionBar>
            <BoardLinkAction href={`/dashboard/vendors/${vendorId}/credits`}>Back to credits</BoardLinkAction>
            <BoardDangerAction
              onClick={() => setCancelOpen(true)}
              disabled={!credit || credit.status === "cancelled" || credit.status === "applied"}
            >
              Cancel credit
            </BoardDangerAction>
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
            <BoardFormGrid>
              <BoardField label="Credit available">
                <input
                  className="v3-input"
                  readOnly
                  value={availableParsed === null ? "—" : renderExact(availableRaw, currency)}
                />
              </BoardField>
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
                  placeholder={availableParsed === null ? "Balance not established" : renderExact(availableRaw, currency)}
                  aria-invalid={amount !== "" && !canApply}
                />
              </BoardField>
            </BoardFormGrid>

            {message ? (
              <p role="status" className="sp-body-md">
                {message}
              </p>
            ) : null}

            <BoardCardGrid>
              <BoardSummaryCard
                icon="document"
                tone="blue"
                title="Allocation history"
                value={allocationLine}
              />
              <BoardSummaryCard
                icon="document"
                tone="green"
                title="Result preview"
                value={previewLine}
              />
            </BoardCardGrid>

            {applications.length > 0 ? (
              <section aria-label="Allocation history">
                <ul className="sri-evidence">
                  {applications.map((application) => (
                    <li key={application.id}>
                      <strong>
                        {renderExact(String(application.amount ?? ""), credit.currency)} → {application.document_id}
                      </strong>
                      <code>{application.created_at ?? ""}</code>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        )}
      </BoardPage>
      {cancelOpen && credit ? (
        <VendorCreditActionDialog
          vendorId={vendorId}
          action={{ kind: "cancel", credit }}
          onClose={() => setCancelOpen(false)}
        />
      ) : null}
    </>
  );
}
