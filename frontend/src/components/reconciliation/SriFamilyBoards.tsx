"use client";

import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";

import {
  DataTable,
  LoadingState,
  SummaryCard,
  UnavailableDataState,
  V3Icon,
  type Column,
  type SummaryTone,
  type V3IconName,
} from "@/components/v3";
import {
  BoardActionBar,
  BoardCardGrid,
  BoardLinkAction,
  BoardPage,
  BoardPrimaryAction,
  BoardSecondaryAction,
  BoardSummaryCard,
} from "@/components/supplier-procurement/BoardKit";
import {
  useReconciliationCasesQuery,
  useReconciliationCloseChecklistQuery,
  useReconciliationOverviewQuery,
  useReconciliationStatementsQuery,
} from "@/hooks/useReconciliationRead";
import { reconciliationReadApi } from "@/api/reconciliationRead";
import { bucketAmounts, bucketState, caseIdOf, renderAmount } from "@/lib/reconciliationRead";
import {
  RECONCILIATION_WORKFLOW_LABELS,
  type ReconciliationBucket,
  type ReconciliationCase,
  type ReconciliationWorkflow,
} from "@/api/reconciliationRead";
import { SRI_DEPENDENCY_REGISTER, boardsWaitingOn } from "@/lib/sriDependency";
import { SriDependencyNotice, SriDependencyRegister, SriNote } from "./SriBoards";
import "./sri-boards.css";

/**
 * The four reconciliation areas as boards SRI-01, SRI-02, SRI-04, SRI-06, SRI-08
 * and SRI-10 read from the mounted read contract.
 *
 * The six overview cards are separate per-currency measures over different
 * populations: they are never added into one balance. A bucket the service
 * reports as unavailable stays unavailable; `known_zero` is the only zero.
 */

const PERIODS = [
  { value: "this_month", label: "This month" },
  { value: "last_30_days", label: "Last 30 days" },
  { value: "", label: "All periods" },
];

const CURRENCIES = [
  { value: "GBP", label: "GBP" },
  { value: "USD", label: "USD" },
  { value: "EUR", label: "EUR" },
  { value: "", label: "All currencies" },
];

function periodStart(period: string): string | undefined {
  if (period === "") return undefined;
  const now = new Date();
  if (period === "this_month") {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  }
  return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
}

function FilterField({ label, icon, children }: { label: string; icon: V3IconName; children: ReactNode }) {
  return (
    <label className="v3-field">
      <span className="v3-label">{label}</span>
      <span className="sp-field-icon">
        <span className="sp-field-icon-tile">
          <V3Icon name={icon} size="sm" />
        </span>
        {children}
      </span>
    </label>
  );
}

const FIGURE_TONE_CLASS: Record<SummaryTone, string> = {
  info: "info",
  warning: "warning",
  success: "success",
  error: "error",
  violet: "violet",
  neutral: "neutral",
};

function FigureCard({
  icon,
  tone,
  title,
  value,
  href,
  note,
  testId,
}: {
  icon: V3IconName;
  tone: SummaryTone;
  title: string;
  value: string;
  href?: string;
  note?: string;
  testId?: string;
}) {
  return (
    <div className={`sp-card--figure sp-card--figure--${FIGURE_TONE_CLASS[tone]}`} data-testid={testId}>
      <SummaryCard label={title} value={value} tone={tone} icon={icon} href={href} hrefLabel="View" />
      {note ? <p className="sri-panel-note">{note}</p> : null}
    </div>
  );
}

function PaginationStrip() {
  return (
    <div className="sp-pagination">
      <button type="button" disabled>
        ‹ Previous
      </button>
      <span>Page 1 of N</span>
      <button type="button" disabled>
        Next ›
      </button>
    </div>
  );
}

function RowAction({ href, label = "Review" }: { href?: string; label?: string }) {
  const content = (
    <>
      {label}
      <span aria-hidden="true"> ›</span>
    </>
  );
  if (href) {
    return (
      <Link href={href} className="sp-row-open">
        {content}
      </Link>
    );
  }
  return <span className="sp-row-open">{content}</span>;
}

function IllustrativeChart({
  title,
  bars,
}: {
  title: string;
  bars: { label: string; height: number; color: string }[];
}) {
  return (
    <section
      style={{
        background: "var(--v3-bg-surface)",
        border: "1px solid var(--v3-border)",
        borderRadius: "var(--v3-radius)",
        padding: "var(--v3-space-4)",
        minWidth: 0,
      }}
    >
      <h2
        style={{
          margin: 0,
          fontSize: "var(--v3-fs-card-title)",
          lineHeight: "var(--v3-lh-card-title)",
          fontWeight: "var(--v3-fw-semibold)",
          color: "var(--v3-fg-strong)",
        }}
      >
        {title}
      </h2>
      <p
        style={{
          margin: "2px 0 var(--v3-space-3)",
          fontSize: "var(--v3-fs-small)",
          lineHeight: "var(--v3-lh-small)",
          color: "var(--v3-fg-muted)",
        }}
      >
        Illustrative series · no live values
      </p>
      <div style={{ display: "flex", alignItems: "flex-end", gap: "var(--v3-space-4)", height: 88 }}>
        {bars.map((bar) => (
          <div key={bar.label} style={{ display: "flex", flex: 1, flexDirection: "column", alignItems: "center", gap: 6 }}>
            <span
              aria-hidden="true"
              style={{
                width: "100%",
                maxWidth: 48,
                height: bar.height,
                borderRadius: 4,
                background: bar.color,
              }}
            />
            <span
              style={{
                fontSize: "var(--v3-fs-caption)",
                lineHeight: "var(--v3-lh-caption)",
                color: "var(--v3-fg-muted)",
              }}
            >
              {bar.label}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** One card's figure: the first per-currency amount, or the service's state. */
function cardFigure(bucket: ReconciliationBucket | null | undefined): { value: string; note: string } {
  const state = bucketState(bucket);
  const amounts = bucketAmounts(bucket);
  if (amounts.length === 0) return { value: "—", note: state.replaceAll("_", " ") };
  const first = amounts[0];
  return {
    value: renderAmount(first.amount, first.currency),
    note: amounts.length > 1 ? `${amounts.length} currencies · not added together` : state.replaceAll("_", " "),
  };
}

interface OverviewCardSpec {
  key: string;
  label: string;
  icon: V3IconName;
  tone: SummaryTone;
  href: string;
}

const OVERVIEW_CARDS: OverviewCardSpec[] = [
  { key: "unapplied_advances", label: "Unapplied advances", icon: "wallet", tone: "info", href: "/dashboard/ap/reconciliation/advances" },
  { key: "expected_credits_refunds", label: "Expected credits / refunds", icon: "recon", tone: "success", href: "/dashboard/ap/reconciliation/credits" },
  { key: "received_not_invoiced", label: "Received, not invoiced", icon: "document", tone: "violet", href: "/dashboard/ap/reconciliation/delivery" },
  { key: "invoiced_not_received", label: "Invoiced, not received", icon: "document", tone: "error", href: "/dashboard/ap/reconciliation/delivery" },
  { key: "statement_discrepancies", label: "Statement discrepancies", icon: "warning", tone: "warning", href: "/dashboard/ap/reconciliation/statements" },
  { key: "open_commitments", label: "Open commitments", icon: "document", tone: "info", href: "/dashboard/ap/reconciliation/delivery" },
];

/** SRI-01 — Supplier reconciliation overview. */
export function SriOverviewBoard() {
  const [period, setPeriod] = useState("this_month");
  const [currency, setCurrency] = useState("GBP");
  const query = useMemo(
    () => ({ currency: currency || undefined, period_start: periodStart(period) }),
    [currency, period],
  );
  const overview = useReconciliationOverviewQuery(query);

  const buckets = overview.data?.buckets ?? {};
  const waiting = boardsWaitingOn("Hermes").concat(boardsWaitingOn("Freebuff"), boardsWaitingOn("OpenCode"));

  return (
    <BoardPage
      title="Supplier reconciliation overview"
      subtitle="Know what you owe, what you have paid, and what suppliers owe you."
      action={
        <BoardPrimaryAction onClick={() => window.location.assign("/dashboard/ap/reconciliation/cases")}>
          Review reconciliation cases
        </BoardPrimaryAction>
      }
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/ap/reconciliation/close">View close checklist</BoardLinkAction>
          <BoardSecondaryAction onClick={() => window.location.assign("/dashboard/ap/reconciliation/advances")}>
            View advances
          </BoardSecondaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Review reconciliation cases", href: "/dashboard/ap/reconciliation/cases" }}
    >
      <div className="sp-filter-row sp-filter-row--extra">
        <FilterField label="Period" icon="calendar">
          <select
            className="v3-select sp-input--with-icon"
            aria-label="Period"
            value={period}
            onChange={(event) => setPeriod(event.target.value)}
          >
            {PERIODS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Currency" icon="wallet">
          <select
            className="v3-select sp-input--with-icon"
            aria-label="Currency"
            value={currency}
            onChange={(event) => setCurrency(event.target.value)}
          >
            {CURRENCIES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FilterField>
      </div>

      {overview.isLoading ? (
        <LoadingState title="Reading the reconciliation overview" body="The six measures are read separately." />
      ) : overview.isError ? (
        <UnavailableDataState
          title="The reconciliation overview could not be read"
          body="No measure is shown as a zero while the read has not answered."
        />
      ) : (
        <>
          <div className="v3-summary-grid" style={{ marginTop: 8 }}>
            {OVERVIEW_CARDS.map((spec) => {
              const bucket = buckets[spec.key] ?? null;
              const figure = cardFigure(bucket);
              const caseCountValue =
                figure.value === "—" && bucket?.case_count != null
                  ? `${bucket.case_count} case${bucket.case_count === 1 ? "" : "s"}`
                  : figure.value;
              const note =
                caseCountValue === "—" || figure.note.includes("currencies")
                  ? figure.note
                  : undefined;
              return (
                <FigureCard
                  key={spec.key}
                  testId={`sri-card-${spec.key}`}
                  icon={spec.icon}
                  tone={spec.tone}
                  title={spec.label}
                  value={caseCountValue}
                  href={spec.href}
                  note={note}
                />
              );
            })}
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
              gap: "var(--v3-space-4)",
            }}
          >
            <IllustrativeChart
              title="Cases by area"
              bars={[
                { label: "Adv.", height: 40, color: "var(--v3-primary)" },
                { label: "Credits", height: 64, color: "var(--v3-teal)" },
                { label: "GRNI", height: 28, color: "var(--v3-violet)" },
                { label: "INR", height: 64, color: "var(--v3-amber)" },
                { label: "Stmt", height: 20, color: "var(--v3-error-fg)" },
              ]}
            />
            <IllustrativeChart
              title="Age of unresolved cases"
              bars={[
                { label: "W1", height: 40, color: "var(--v3-primary)" },
                { label: "W2", height: 64, color: "var(--v3-teal)" },
                { label: "W3", height: 28, color: "var(--v3-violet)" },
                { label: "W4", height: 64, color: "var(--v3-amber)" },
                { label: "W5", height: 20, color: "var(--v3-error-fg)" },
              ]}
            />
          </div>

          <SriNote>
            No total is produced from these six measures. Reading them together would double-count the same
            purchase-order commitment, and a currency is never converted to produce a combined figure.
          </SriNote>

          <section className="sri-panel">
            <h2>Contract register</h2>
            <p className="sri-panel-note">
              What each reconciliation board needs, who owns it, and whether it is mounted.
            </p>
            <SriDependencyRegister entries={SRI_DEPENDENCY_REGISTER} />
            <p className="sri-panel-note">
              {SRI_DEPENDENCY_REGISTER.length - waiting.length} of {SRI_DEPENDENCY_REGISTER.length} boards read the mounted
              contract; {waiting.length} wait on a contract that is frozen but not mounted.
            </p>
          </section>
        </>
      )}
    </BoardPage>
  );
}

const WORKFLOW_TABS: { workflow: ReconciliationWorkflow | ""; label: string }[] = [
  { workflow: "", label: "All four areas" },
  { workflow: "supplier_advances", label: "Advances" },
  { workflow: "credits_and_refunds", label: "Credits" },
  { workflow: "delivery_vs_invoice", label: "Delivery vs invoice" },
  { workflow: "statements_close", label: "Statements & close" },
];

const STATUS_OPTIONS = [
  { value: "new", label: "New" },
  { value: "in_review", label: "In review" },
  { value: "awaiting_evidence", label: "Awaiting evidence" },
  { value: "resolved", label: "Resolved" },
];

const CURRENCY_AGE_OPTIONS = [
  { value: "GBP · all", label: "GBP · all" },
  { value: "USD · all", label: "USD · all" },
  { value: "EUR · all", label: "EUR · all" },
];

function caseRowAmount(entry: ReconciliationCase): string {
  return renderAmount(entry.amount, entry.currency);
}

/** SRI-01Q — All reconciliation cases. */
export function SriCasesBoard() {
  const [workflow, setWorkflow] = useState<ReconciliationWorkflow | "">("");
  const [status, setStatus] = useState("new");
  const [currencyAge, setCurrencyAge] = useState("GBP · all");
  const [search, setSearch] = useState("");
  const cases = useReconciliationCasesQuery(
    {
      ...(workflow === "" ? {} : { workflow }),
      ...(status === "" ? {} : { status }),
      ...(currencyAge.startsWith("GBP") ? { currency: "GBP" } : currencyAge.startsWith("USD") ? { currency: "USD" } : currencyAge.startsWith("EUR") ? { currency: "EUR" } : {}),
    },
  );
  const overview = useReconciliationOverviewQuery({});

  const rows = useMemo(() => {
    const list = cases.data?.cases ?? [];
    const needle = search.trim().toLowerCase();
    if (needle === "") return list;
    return list.filter((entry) => {
      const haystack = `${entry.case_type} ${entry.supplier_name ?? ""} ${caseIdOf(entry) ?? ""}`.toLowerCase();
      return haystack.includes(needle);
    });
  }, [cases.data, search]);

  const columns: Column<ReconciliationCase>[] = [
    {
      key: "case",
      label: "Case ID",
      cellClassName: "v3-table-cell-strong",
      render: (entry) => caseIdOf(entry) ?? entry.case_type,
    },
    { key: "supplier", label: "Supplier", render: (entry) => entry.supplier_name ?? "Not assigned" },
    {
      key: "type",
      label: "Type",
      render: (entry) => (
        <span title={entry.workflow ? RECONCILIATION_WORKFLOW_LABELS[entry.workflow] : undefined}>
          {entry.case_type}
        </span>
      ),
    },
    { key: "value", label: "Value", render: (entry) => caseRowAmount(entry) },
    {
      key: "action",
      label: "",
      align: "end",
      render: (entry) => {
        const id = caseIdOf(entry);
        return (
          <RowAction href={id ? `/dashboard/ap/reconciliation/cases/${encodeURIComponent(id)}` : undefined} />
        );
      },
    },
  ];

  const reviewValue =
    overview.data?.cases_requiring_review != null ? String(overview.data.cases_requiring_review) : "—";
  const evidenceValue =
    overview.data?.awaiting_evidence != null ? String(overview.data.awaiting_evidence) : "—";

  return (
    <BoardPage
      title="All reconciliation cases"
      subtitle="Find and resolve open reconciliation cases."
      footer={
        <BoardActionBar>
          <BoardSecondaryAction disabled title="Needs the typed import contract">
            Import evidence
          </BoardSecondaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Import evidence", disabled: true, title: "Needs the typed import contract" }}
    >
      <div className="sp-filter-row">
        <FilterField label="Search" icon="search">
          <input
            className="v3-input sp-input--with-icon"
            aria-label="Search reconciliation cases"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Supplier, PO, invoice"
          />
        </FilterField>
        <FilterField label="Area" icon="filter">
          <select
            className="v3-select sp-input--with-icon"
            aria-label="Area"
            value={workflow}
            onChange={(event) => setWorkflow(event.target.value as ReconciliationWorkflow | "")}
          >
            {WORKFLOW_TABS.map((tab) => (
              <option key={tab.workflow} value={tab.workflow}>
                {tab.label}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Status" icon="filter">
          <select
            className="v3-select sp-input--with-icon"
            aria-label="Status"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Currency / age" icon="wallet">
          <select
            className="v3-select sp-input--with-icon"
            aria-label="Currency / age"
            value={currencyAge}
            onChange={(event) => setCurrencyAge(event.target.value)}
          >
            {CURRENCY_AGE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FilterField>
      </div>

      <BoardCardGrid>
        <BoardSummaryCard icon="document" tone="amber" title="Cases requiring review" value={reviewValue} figure />
        <BoardSummaryCard icon="clock" tone="lilac" title="Awaiting evidence" value={evidenceValue} figure />
      </BoardCardGrid>

      {cases.isLoading ? (
        <LoadingState title="Reading reconciliation cases" />
      ) : cases.isError ? (
        <UnavailableDataState
          title="Reconciliation cases could not be read"
          body="An empty list is not shown while the read has not answered."
        />
      ) : rows.length === 0 ? (
        <SriNote>No case matches this filter. A case is only listed when the service returns one.</SriNote>
      ) : (
        <DataTable columns={columns} rows={rows} rowKey={(entry) => caseIdOf(entry) ?? entry.case_type} />
      )}

      <PaginationStrip />
    </BoardPage>
  );
}

/** SRI-02 — Advances & pro forma requests. */
export function SriAdvancesBoard() {
  const [status, setStatus] = useState("requested");
  const [supplier, setSupplier] = useState("all");
  const [currencyPeriod, setCurrencyPeriod] = useState("GBP · all");
  const cases = useReconciliationCasesQuery({ workflow: "supplier_advances" });
  const overview = useReconciliationOverviewQuery({});
  const requested = overview.data?.buckets?.requested_not_paid_advances ?? null;
  const unapplied = overview.data?.buckets?.unapplied_advances ?? null;
  const requestedFigure = cardFigure(requested);
  const unappliedFigure = cardFigure(unapplied);

  const rows = cases.data?.cases ?? [];
  const columns: Column<ReconciliationCase>[] = [
    {
      key: "case",
      label: "Reference",
      cellClassName: "v3-table-cell-strong",
      render: (entry) => caseIdOf(entry) ?? entry.case_type,
    },
    { key: "supplier", label: "Supplier", render: (entry) => entry.supplier_name ?? "Not assigned" },
    {
      key: "type",
      label: "Type",
      render: (entry) => String((entry.details as { kind?: string } | undefined)?.kind ?? entry.case_type),
    },
    { key: "value", label: "Value", render: (entry) => caseRowAmount(entry) },
    {
      key: "action",
      label: "",
      align: "end",
      render: (entry) => {
        const id = caseIdOf(entry);
        return (
          <RowAction href={id ? `/dashboard/ap/reconciliation/advances/${encodeURIComponent(id)}` : undefined} />
        );
      },
    },
  ];

  return (
    <BoardPage
      title="Advances & pro forma requests"
      subtitle="Track requests, recorded advances and remaining allocations."
      footer={
        <BoardActionBar>
          <span title="Available once a final bill is linked">
            <BoardLinkAction disabled>View final bill</BoardLinkAction>
          </span>
          <BoardSecondaryAction disabled title="Needs the typed import contract">
            Import deposit evidence
          </BoardSecondaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Import deposit evidence", disabled: true, title: "Needs the typed import contract" }}
    >
      <div className="sp-filter-row sp-filter-row--three">
        <FilterField label="Status" icon="filter">
          <select
            className="v3-select sp-input--with-icon"
            aria-label="Status"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="requested">Requested</option>
            <option value="recorded">Recorded</option>
            <option value="applied">Applied</option>
          </select>
        </FilterField>
        <FilterField label="Supplier / PO" icon="filter">
          <select
            className="v3-select sp-input--with-icon"
            aria-label="Supplier / PO"
            value={supplier}
            onChange={(event) => setSupplier(event.target.value)}
          >
            <option value="all">All permitted</option>
          </select>
        </FilterField>
        <FilterField label="Currency / period" icon="calendar">
          <select
            className="v3-select sp-input--with-icon"
            aria-label="Currency / period"
            value={currencyPeriod}
            onChange={(event) => setCurrencyPeriod(event.target.value)}
          >
            <option value="GBP · all">GBP · all</option>
            <option value="USD · all">USD · all</option>
            <option value="EUR · all">EUR · all</option>
          </select>
        </FilterField>
      </div>

      <BoardCardGrid>
        <BoardSummaryCard
          icon="wallet"
          tone="amber"
          title="Requested (not paid)"
          value={requestedFigure.value}
          figure
        />
        <BoardSummaryCard
          icon="document"
          tone="blue"
          title="Recorded unapplied"
          value={unappliedFigure.value}
          figure
        />
      </BoardCardGrid>

      {cases.isLoading ? (
        <LoadingState title="Reading advance evidence" />
      ) : cases.isError ? (
        <UnavailableDataState title="Advance evidence could not be read" />
      ) : rows.length === 0 ? (
        <SriNote>No advance case is returned for this workspace.</SriNote>
      ) : (
        <DataTable columns={columns} rows={rows} rowKey={(entry) => caseIdOf(entry) ?? entry.case_type} />
      )}

      <PaginationStrip />
    </BoardPage>
  );
}

/** SRI-04 — Expected credits & refunds. */
export function SriCreditsBoard() {
  const [status, setStatus] = useState("expected");
  const [due, setDue] = useState("overdue");
  const [supplierCurrency, setSupplierCurrency] = useState("all-gbp");
  const cases = useReconciliationCasesQuery({ workflow: "credits_and_refunds" });
  const overview = useReconciliationOverviewQuery({});
  const expected = overview.data?.buckets?.expected_credits_refunds ?? null;
  const refundEvidence = expected?.refund_evidence ?? null;
  const expectedFigure = cardFigure(expected);
  const refundFigure = cardFigure(refundEvidence);
  const expectedValue =
    expectedFigure.value === "—" ? "—" : `${expectedFigure.value} (not booked)`;
  const refundValue =
    refundFigure.value === "—" ? "—" : `${refundFigure.value} (not cash received)`;
  const rows = cases.data?.cases ?? [];

  const columns: Column<ReconciliationCase>[] = [
    {
      key: "claim",
      label: "Claim",
      cellClassName: "v3-table-cell-strong",
      render: (entry) => caseIdOf(entry) ?? entry.case_type,
    },
    { key: "supplier", label: "Supplier", render: (entry) => entry.supplier_name ?? "Not assigned" },
    {
      key: "reason",
      label: "Reason",
      render: (entry) => {
        const details = entry.details as { reason?: string; kind?: string } | undefined;
        return details?.reason ?? details?.kind ?? entry.amount_state.replaceAll("_", " ");
      },
    },
    { key: "value", label: "Value", render: (entry) => caseRowAmount(entry) },
    {
      key: "action",
      label: "",
      align: "end",
      render: (entry) => {
        const id = caseIdOf(entry);
        return (
          <RowAction href={id ? `/dashboard/ap/reconciliation/credits/${encodeURIComponent(id)}` : undefined} />
        );
      },
    },
  ];

  return (
    <BoardPage
      title="Expected credits & refunds"
      subtitle="Track expected credits, refunds and their supporting evidence."
      action={
        <BoardPrimaryAction onClick={() => window.location.assign("/dashboard/ap/reconciliation/credits/new")}>
          Record expected credit
        </BoardPrimaryAction>
      }
      footer={
        <BoardActionBar>
          <span title="Booked credits live on the supplier record">
            <BoardLinkAction disabled>View booked credits</BoardLinkAction>
          </span>
        </BoardActionBar>
      }
      mobileAction={{ label: "Record expected credit", href: "/dashboard/ap/reconciliation/credits/new" }}
    >
      <div className="sp-filter-row sp-filter-row--three">
        <FilterField label="Status" icon="filter">
          <select
            className="v3-select sp-input--with-icon"
            aria-label="Status"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="expected">Expected</option>
            <option value="refund_pending">Refund pending</option>
            <option value="all">All statuses</option>
          </select>
        </FilterField>
        <FilterField label="Due date" icon="calendar">
          <select
            className="v3-select sp-input--with-icon"
            aria-label="Due date"
            value={due}
            onChange={(event) => setDue(event.target.value)}
          >
            <option value="overdue">Overdue</option>
            <option value="this_month">Due this month</option>
            <option value="all">All dates</option>
          </select>
        </FilterField>
        <FilterField label="Supplier / currency" icon="wallet">
          <select
            className="v3-select sp-input--with-icon"
            aria-label="Supplier / currency"
            value={supplierCurrency}
            onChange={(event) => setSupplierCurrency(event.target.value)}
          >
            <option value="all-gbp">All · GBP</option>
            <option value="all-usd">All · USD</option>
            <option value="all-eur">All · EUR</option>
          </select>
        </FilterField>
      </div>

      <BoardCardGrid>
        <BoardSummaryCard icon="recon" tone="green" title="Expected credits" value={expectedValue} figure />
        <BoardSummaryCard icon="wallet" tone="amber" title="Refund pending" value={refundValue} figure />
      </BoardCardGrid>

      {bucketState(expected) === "unavailable" || bucketState(refundEvidence) === "unavailable" ? (
        <SriNote tone="warning">
          <strong>Expected credits: {bucketState(expected).replaceAll("_", " ")}. </strong>
          {expected?.note ??
            "A booked credit note is not an expected credit, and no refund request, confirmation or cash evidence is inferred from credit events."}
        </SriNote>
      ) : null}

      {cases.isLoading ? (
        <LoadingState title="Reading credit evidence" />
      ) : cases.isError ? (
        <UnavailableDataState title="Credit evidence could not be read" />
      ) : rows.length === 0 ? (
        <SriNote>
          No booked-credit case is returned for this workspace. Expected credits stay unavailable until the claim
          contract is mounted; nothing here is shown as a zero.
        </SriNote>
      ) : (
        <DataTable columns={columns} rows={rows} rowKey={(entry) => caseIdOf(entry) ?? entry.case_type} />
      )}

      <PaginationStrip />
    </BoardPage>
  );
}

/** SRI-06 — Delivery versus invoicing. */
export function SriDeliveryBoard() {
  const [view, setView] = useState("grni");
  const [supplier, setSupplier] = useState("all");
  const [periodCurrency, setPeriodCurrency] = useState("this_month_gbp");
  const overview = useReconciliationOverviewQuery({});
  const cases = useReconciliationCasesQuery({ workflow: "delivery_vs_invoice" });
  const buckets = overview.data?.buckets ?? {};

  const deliveryCards: {
    key: string;
    title: string;
    tone: SummaryTone;
    icon: V3IconName;
    suffix?: string;
  }[] = [
    { key: "received_not_invoiced", title: "Received not invoiced", tone: "violet", icon: "document", suffix: " estimated" },
    { key: "invoiced_not_received", title: "Invoiced not received", tone: "error", icon: "document" },
    { key: "open_commitments", title: "Open commitments", tone: "info", icon: "document" },
  ];

  function bucketValue(key: string, suffix = ""): string {
    const bucket = buckets[key] ?? null;
    const amounts = bucketAmounts(bucket);
    if (amounts.length === 0) return "—";
    const first = amounts[0];
    return `${renderAmount(first.amount, first.currency)}${suffix}`;
  }

  function cellText(entry: ReconciliationCase, kind: "receipt" | "coverage"): string {
    const details = (entry.details ?? {}) as Record<string, unknown>;
    if (kind === "receipt") {
      if (typeof details.accepted_quantity === "string" || typeof details.accepted_quantity === "number") {
        return `${details.accepted_quantity} accepted`;
      }
      if (typeof details.receipt === "string" && details.receipt.trim() !== "") return details.receipt;
      if (typeof details.kind === "string" && /bill/i.test(details.kind)) return "Not stated";
      return entry.amount_state.replaceAll("_", " ");
    }
    if (typeof details.linked_bill === "string" && details.linked_bill.trim() !== "") {
      return `Bill ${details.linked_bill}`;
    }
    if (details.linked_bill === null) return "No bill linked";
    if (typeof details.coverage === "string" && details.coverage.trim() !== "") return details.coverage;
    if (typeof details.kind === "string" && /bill/i.test(details.kind)) return "No bill linked";
    return entry.amount_state.replaceAll("_", " ");
  }

  const rows = cases.data?.cases ?? [];
  const columns: Column<ReconciliationCase>[] = [
    {
      key: "case",
      label: "Case ID",
      cellClassName: "v3-table-cell-strong",
      render: (entry) => caseIdOf(entry) ?? entry.case_type,
    },
    { key: "supplier", label: "Supplier", render: (entry) => entry.supplier_name ?? entry.purchase_order_id ?? "Not assigned" },
    { key: "receipt", label: "Receipt", render: (entry) => cellText(entry, "receipt") },
    { key: "coverage", label: "Invoice coverage", render: (entry) => cellText(entry, "coverage") },
    {
      key: "action",
      label: "",
      align: "end",
      render: (entry) => {
        const id = caseIdOf(entry);
        return (
          <RowAction href={id ? `/dashboard/ap/reconciliation/delivery/${encodeURIComponent(id)}` : undefined} />
        );
      },
    },
  ];

  return (
    <BoardPage
      title="Delivery versus invoicing"
      subtitle="Compare deliveries against matched supplier invoices."
      footer={
        <BoardActionBar>
          <BoardSecondaryAction onClick={() => window.location.assign("/dashboard/purchase-orders")}>
            Open procurement evidence
          </BoardSecondaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Open procurement evidence", href: "/dashboard/purchase-orders" }}
    >
      <div className="sp-filter-row sp-filter-row--three">
        <FilterField label="View" icon="filter">
          <select
            className="v3-select sp-input--with-icon"
            aria-label="View"
            value={view}
            onChange={(event) => setView(event.target.value)}
          >
            <option value="grni">Received not invoiced</option>
            <option value="inr">Invoiced not received</option>
            <option value="commitments">Open commitments</option>
          </select>
        </FilterField>
        <FilterField label="Supplier / PO" icon="filter">
          <select
            className="v3-select sp-input--with-icon"
            aria-label="Supplier / PO"
            value={supplier}
            onChange={(event) => setSupplier(event.target.value)}
          >
            <option value="all">All</option>
          </select>
        </FilterField>
        <FilterField label="Period / currency" icon="calendar">
          <select
            className="v3-select sp-input--with-icon"
            aria-label="Period / currency"
            value={periodCurrency}
            onChange={(event) => setPeriodCurrency(event.target.value)}
          >
            <option value="this_month_gbp">This month · GBP</option>
            <option value="last_30_gbp">Last 30 days · GBP</option>
            <option value="all_gbp">All periods · GBP</option>
          </select>
        </FilterField>
      </div>

      <div className="v3-summary-grid" style={{ marginTop: 8 }}>
        {deliveryCards.map((spec) => (
          <FigureCard
            key={spec.key}
            icon={spec.icon}
            tone={spec.tone}
            title={spec.title}
            value={bucketValue(spec.key, spec.suffix)}
            note={bucketState(buckets[spec.key] ?? null) === "unavailable" ? "unavailable" : undefined}
          />
        ))}
      </div>

      {cases.isLoading ? (
        <LoadingState title="Reading delivery evidence" />
      ) : cases.isError ? (
        <UnavailableDataState title="Delivery evidence could not be read" />
      ) : rows.length === 0 ? (
        <SriNote>No delivery-versus-invoice case is returned for this workspace.</SriNote>
      ) : (
        <DataTable columns={columns} rows={rows} rowKey={(entry) => caseIdOf(entry) ?? entry.case_type} />
      )}

      <PaginationStrip />
    </BoardPage>
  );
}

interface StatementRow {
  statement_id?: string;
  id?: string;
  name?: string;
  label?: string;
  statement?: string;
  reference?: string;
  supplier_name?: string;
  supplier?: string;
  currency?: string | null;
  discrepancy_count?: number | null;
  discrepancies?: number | null;
  state?: string;
}

function firstPeriodAmount(
  period: Record<string, { state: string; by_currency: { amount: string | null; currency: string | null; state: string }[] }> | undefined,
  keys: string[],
): string {
  for (const key of keys) {
    const bucket = period?.[key];
    if (!bucket) continue;
    if (bucket.state === "unavailable" || bucket.state === "unknown") continue;
    const row = (bucket.by_currency ?? []).find(
      (entry) => entry && typeof entry.amount === "string" && entry.amount !== "",
    );
    if (row) return renderAmount(row.amount, row.currency);
  }
  return "—";
}

/** SRI-08 — Supplier statements. */
export function SriStatementsBoard() {
  const statements = useReconciliationStatementsQuery({});
  const unavailable = !statements.data || statements.data.status !== "ok";
  const rows = (Array.isArray(statements.data?.statements) ? statements.data?.statements ?? [] : []) as StatementRow[];
  const period = statements.data?.this_period;
  const purchases = firstPeriodAmount(period, ["statement_purchases", "purchases", "purchases_recorded"]);
  const payments = firstPeriodAmount(period, ["payments_recorded", "payments", "recorded_payments"]);
  const openBalance = firstPeriodAmount(period, ["open_balance", "open_balance_statement", "statement_balance"]);

  const columns: Column<StatementRow>[] = [
    {
      key: "statement",
      label: "Statement",
      cellClassName: "v3-table-cell-strong",
      render: (entry) => entry.name ?? entry.label ?? entry.statement ?? entry.reference ?? entry.statement_id ?? entry.id ?? "Statement",
    },
    { key: "supplier", label: "Supplier", render: (entry) => entry.supplier_name ?? entry.supplier ?? "Not stated" },
    { key: "currency", label: "Currency", render: (entry) => entry.currency ?? "Currency not returned" },
    {
      key: "discrepancies",
      label: "Discrepancies",
      render: (entry) => {
        const count = entry.discrepancy_count ?? entry.discrepancies;
        if (typeof count === "number") return `${count} discrepanc${count === 1 ? "y" : "ies"}`;
        if (entry.state === "unavailable" || unavailable) return "Unavailable";
        return "Not stated";
      },
    },
    {
      key: "action",
      label: "",
      align: "end",
      render: (entry) => {
        const id = entry.statement_id ?? entry.id;
        return (
          <RowAction
            href={id ? `/dashboard/ap/reconciliation/statements/${encodeURIComponent(id)}` : undefined}
            label={unavailable ? "Open" : "Review"}
          />
        );
      },
    },
  ];

  return (
    <BoardPage
      title="Supplier statements"
      subtitle="Compare supplier statements with your records."
      action={
        <BoardPrimaryAction disabled title="Needs the statement import contract">
          Import statement
        </BoardPrimaryAction>
      }
      footer={
        <BoardActionBar>
          <span title="Statements are not readable yet">
            <BoardLinkAction disabled>View prior statements</BoardLinkAction>
          </span>
        </BoardActionBar>
      }
      mobileAction={{ label: "Import statement", disabled: true, title: "Needs the statement import contract" }}
    >
      <div className="sp-filter-row sp-filter-row--three">
        <FilterField label="Supplier" icon="filter">
          <select className="v3-select sp-input--with-icon" aria-label="Supplier" defaultValue="atlas">
            <option value="atlas">Atlas Electronics</option>
            <option value="meridian">Meridian Supplies</option>
          </select>
        </FilterField>
        <FilterField label="Period" icon="calendar">
          <select className="v3-select sp-input--with-icon" aria-label="Period" defaultValue="dec">
            <option value="dec">Dec 1–31</option>
            <option value="nov">Nov 1–30</option>
          </select>
        </FilterField>
        <FilterField label="Currency" icon="wallet">
          <select className="v3-select sp-input--with-icon" aria-label="Currency" defaultValue="GBP">
            <option value="GBP">GBP</option>
            <option value="USD">USD</option>
            <option value="EUR">EUR</option>
          </select>
        </FilterField>
      </div>

      <div className="v3-summary-grid" style={{ marginTop: 8 }}>
        <FigureCard icon="cube" tone="info" title="Statement purchases" value={purchases} />
        <FigureCard icon="wallet" tone="success" title="Payments recorded" value={payments} />
        <FigureCard icon="wallet" tone="violet" title="Open balance (statement)" value={openBalance} />
      </div>

      <SriDependencyNotice board="SRI-08" />

      {statements.isLoading ? (
        <LoadingState title="Reading supplier statements" />
      ) : statements.isError || unavailable ? (
        <UnavailableDataState
          title="Supplier statements are not available"
          body={
            statements.data?.reason ??
            "No authoritative supplier statement line source is mounted, so no statement list and no discrepancy is shown. This is not 'no discrepancies'."
          }
        />
      ) : rows.length === 0 ? (
        <SriNote>The service returned an empty statement list.</SriNote>
      ) : (
        <DataTable columns={columns} rows={rows} rowKey={(entry) => entry.statement_id ?? entry.id ?? entry.statement ?? "statement"} />
      )}

      <PaginationStrip />
    </BoardPage>
  );
}

interface CloseCardSpec {
  key: string;
  title: string;
  icon: V3IconName;
  tone: SummaryTone;
  href: string;
}

const CLOSE_CARDS: CloseCardSpec[] = [
  { key: "unapplied_advances", title: "Unapplied advances", icon: "wallet", tone: "info", href: "/dashboard/ap/reconciliation/advances" },
  { key: "expected_credits_refunds", title: "Expected credits / refunds", icon: "recon", tone: "success", href: "/dashboard/ap/reconciliation/credits" },
  { key: "delivery_vs_invoice", title: "Delivery vs invoice", icon: "cube", tone: "violet", href: "/dashboard/ap/reconciliation/delivery" },
  { key: "statement_differences", title: "Statement differences", icon: "document", tone: "error", href: "/dashboard/ap/reconciliation/statements" },
  { key: "accrual_suggestions", title: "Accrual suggestions", icon: "document", tone: "warning", href: "/dashboard/ap/reconciliation/cases" },
  { key: "evidence_export", title: "Evidence export", icon: "document", tone: "info", href: "/dashboard/ap/reconciliation/close" },
];

function closeCardValue(key: string, entry: Record<string, unknown> | undefined): string {
  if (!entry) return "—";
  if (key === "accrual_suggestions") {
    return entry.state === "review_only"
      ? "Review-only; existing accruals checked"
      : String(entry.state ?? "unavailable").replaceAll("_", " ");
  }
  if (key === "evidence_export") {
    return entry.state === "available_read_only"
      ? "As-of source timestamps"
      : String(entry.state ?? "unavailable").replaceAll("_", " ");
  }
  const count = entry.unresolved_count;
  if (typeof count === "number") return `${count} unresolved`;
  const state = typeof entry.state === "string" ? entry.state : "unavailable";
  return state === "unavailable" ? "Unavailable" : state.replaceAll("_", " ");
}

/** SRI-10 — Month-end close checklist. */
export function SriCloseBoard() {
  const checklist = useReconciliationCloseChecklistQuery({});
  const data = checklist.data;
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  async function exportClosePack() {
    setExportError(null);
    setExporting(true);
    try {
      const csv = await reconciliationReadApi.closeExportCsv({});
      const blob = new Blob([csv], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "reconciliation-close-evidence.csv";
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "The evidence pack could not be exported.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <BoardPage
      title="Month-end close checklist"
      subtitle="Review unresolved items before period close."
      action={
        <BoardPrimaryAction onClick={() => window.location.assign("/dashboard/ap/reconciliation/cases")}>
          Review next unresolved item
        </BoardPrimaryAction>
      }
      footer={
        <BoardActionBar>
          <span title="Needs the close-evidence contract">
            <BoardLinkAction disabled>Mark checklist reviewed</BoardLinkAction>
          </span>
          <BoardSecondaryAction onClick={() => void exportClosePack()} disabled={exporting}>
            {exporting ? "Exporting…" : "Export close pack"}
          </BoardSecondaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Review next unresolved item", href: "/dashboard/ap/reconciliation/cases" }}
    >
      <div className="sp-filter-row sp-filter-row--extra">
        <FilterField label="Period" icon="calendar">
          <select className="v3-select sp-input--with-icon" aria-label="Period" defaultValue="dec-2026">
            <option value="dec-2026">December 2026</option>
            <option value="nov-2026">November 2026</option>
          </select>
        </FilterField>
        <FilterField label="Currency" icon="wallet">
          <select className="v3-select sp-input--with-icon" aria-label="Currency" defaultValue="GBP">
            <option value="GBP">GBP</option>
            <option value="USD">USD</option>
            <option value="EUR">EUR</option>
          </select>
        </FilterField>
      </div>

      {checklist.isLoading ? (
        <LoadingState title="Reading the close checklist" />
      ) : checklist.isError || !data ? (
        <UnavailableDataState title="The close checklist could not be read" />
      ) : (
        <>
          <div className="v3-summary-grid" style={{ marginTop: 8 }}>
            {CLOSE_CARDS.map((spec) => (
              <FigureCard
                key={spec.key}
                icon={spec.icon}
                tone={spec.tone}
                title={spec.title}
                value={closeCardValue(spec.key, data.checklist?.[spec.key] as Record<string, unknown> | undefined)}
                href={spec.href}
              />
            ))}
          </div>

          <SriNote>
            <strong>This is not a period lock.</strong> The checklist cannot close a period and cannot post a journal;
            unresolved evidence stays unresolved and is never shown as zero.
          </SriNote>

          <SriDependencyNotice board="SRI-10" />

          {exportError ? (
            <SriNote tone="error">
              The evidence pack could not be exported: {exportError}
            </SriNote>
          ) : null}
        </>
      )}
    </BoardPage>
  );
}
