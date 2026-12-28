"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

import { Button, DataTable, LoadingState, Pagination, SearchField, SelectField, StatusBadge, UnavailableDataState, type Column } from "@/components/v3";
import { BoardActionBar, BoardCardGrid, BoardPage, BoardLinkAction, BoardPrimaryAction, BoardSecondaryAction, BoardSummaryCard } from "@/components/supplier-procurement/BoardKit";
import {
  useReconciliationCasesQuery,
  useReconciliationCloseChecklistQuery,
  useReconciliationOverviewQuery,
  useReconciliationStatementsQuery,
} from "@/hooks/useReconciliationRead";
import { bucketAmounts, bucketState, caseIdOf, renderAmount } from "@/lib/reconciliationRead";
import { RECONCILIATION_WORKFLOW_LABELS, type ReconciliationCase, type ReconciliationWorkflow } from "@/api/reconciliationRead";
import { SRI_DEPENDENCY_REGISTER, boardsWaitingOn } from "@/lib/sriDependency";
import { advancePosition } from "@/lib/sriAdvanceAllocation";
import { exposureMeasures } from "@/lib/sriDeliveryVariance";
import { SYNTHETIC_ADVANCE } from "@/lib/sriFixtures";
import { SriDependencyNotice, SriDependencyRegister, SriFacts, SriNote, SriPanel, SriSynthetic } from "./SriBoards";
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
  { value: "", label: "All periods" },
  { value: "this_month", label: "This month" },
  { value: "last_30_days", label: "Last 30 days" },
];

const CURRENCIES = [
  { value: "", label: "All currencies" },
  { value: "GBP", label: "GBP" },
  { value: "USD", label: "USD" },
  { value: "EUR", label: "EUR" },
];

interface OverviewCardSpec {
  key: string;
  label: string;
  icon: string;
  tone: "info" | "warning" | "success" | "error" | "violet" | "neutral";
  href?: string;
}

const OVERVIEW_CARDS: OverviewCardSpec[] = [
  { key: "unapplied_advances", label: "Unapplied advances", icon: "wallet", tone: "info", href: "/dashboard/ap/reconciliation/advances" },
  { key: "expected_credits_refunds", label: "Expected credits / refunds", icon: "recon", tone: "violet", href: "/dashboard/ap/reconciliation/credits" },
  { key: "received_not_invoiced", label: "Received, not invoiced", icon: "cube", tone: "warning", href: "/dashboard/ap/reconciliation/delivery" },
  { key: "invoiced_not_received", label: "Invoiced, not received", icon: "document", tone: "warning", href: "/dashboard/ap/reconciliation/delivery" },
  { key: "statement_discrepancies", label: "Statement discrepancies", icon: "chart", tone: "neutral", href: "/dashboard/ap/reconciliation/statements" },
  { key: "open_commitments", label: "Open commitments", icon: "cube", tone: "neutral", href: "/dashboard/ap/reconciliation/delivery" },
];

/** One card's figure: the first per-currency amount, or the service's state. */
function cardFigure(bucket: Parameters<typeof bucketAmounts>[0]): { value: string; note: string } {
  const state = bucketState(bucket);
  const amounts = bucketAmounts(bucket);
  if (amounts.length === 0) return { value: "—", note: state.replaceAll("_", " ") };
  const first = amounts[0];
  return {
    value: renderAmount(first.amount, first.currency),
    note: amounts.length > 1 ? `${amounts.length} currencies · not added together` : state.replaceAll("_", " "),
  };
}

/** SRI-01 — Supplier reconciliation overview. */
export function SriOverviewBoard() {
  const [period, setPeriod] = useState("");
  const [currency, setCurrency] = useState("");
  const query = useMemo(
    () => ({ currency: currency || undefined, period_start: period === "" ? undefined : undefined }),
    [currency, period],
  );
  const overview = useReconciliationOverviewQuery(query);

  const buckets = overview.data?.buckets ?? {};
  const waiting = boardsWaitingOn("Hermes").concat(boardsWaitingOn("Freebuff"), boardsWaitingOn("OpenCode"));

  return (
    <BoardPage
      title="Supplier reconciliation overview"
      subtitle="Four reconciliation areas under one module. The measures are separate and are never summed into a single balance."
      footer={
        <BoardActionBar>
          <BoardSecondaryAction disabled title="Available once the tracking contract is mounted">
            View close checklist
          </BoardSecondaryAction>
          <BoardSecondaryAction disabled title="Available once the tracking contract is mounted">
            View advances
          </BoardSecondaryAction>
          <BoardPrimaryAction
            onClick={() => {
              window.location.assign("/dashboard/ap/reconciliation/cases");
            }}
          >
            Review reconciliation cases
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Review cases", href: "/dashboard/ap/reconciliation/cases" }}
    >
      <div className="sp-filter-row sp-filter-row--extra">
        <SelectField
          label="Period"
          name="period"
          value={period}
          options={PERIODS}
          onChange={(event) => setPeriod(event.target.value)}
        />
        <SelectField
          label="Currency"
          name="currency"
          value={currency}
          options={CURRENCIES}
          onChange={(event) => setCurrency(event.target.value)}
        />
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
          <BoardCardGrid>
            {OVERVIEW_CARDS.map((spec) => {
              const bucket = buckets[spec.key] ?? null;
              const figure = cardFigure(bucket);
              return (
                <div key={spec.key} data-testid={`sri-card-${spec.key}`}>
                  <BoardSummaryCard
                    icon={spec.icon}
                    tone={spec.tone === "neutral" ? "neutral" : spec.tone === "info" ? "blue" : spec.tone === "warning" ? "amber" : spec.tone === "violet" ? "lilac" : spec.tone === "error" ? "red" : spec.tone === "success" ? "green" : "neutral"}
                    title={spec.label}
                    value={figure.value}
                    figure
                  />
                  <p className="sri-panel-note">
                    {figure.note}
                    {bucket?.case_count != null ? ` · ${bucket.case_count} case${bucket.case_count === 1 ? "" : "s"}` : ""}
                  </p>
                </div>
              );
            })}
          </BoardCardGrid>

          <SriNote>
            No total is produced from these six measures. Reading them together would double-count the same
            purchase-order commitment, and a currency is never converted to produce a combined figure.
          </SriNote>

          <SriPanel title="Contract register" note="What each reconciliation board needs, who owns it, and whether it is mounted.">
            <SriDependencyRegister entries={SRI_DEPENDENCY_REGISTER} />
            <p className="sri-panel-note">
              {SRI_DEPENDENCY_REGISTER.length - waiting.length} of {SRI_DEPENDENCY_REGISTER.length} boards read the mounted
              contract; {waiting.length} wait on a contract that is frozen but not mounted.
            </p>
          </SriPanel>
        </>
      )}
    </BoardPage>
  );
}

const WORKFLOW_TABS: { workflow: ReconciliationWorkflow | ""; label: string }[] = [
  { workflow: "", label: "All" },
  { workflow: "supplier_advances", label: "Advances" },
  { workflow: "credits_and_refunds", label: "Credits" },
  { workflow: "delivery_vs_invoice", label: "Delivery vs invoice" },
  { workflow: "statements_close", label: "Statements & close" },
];

function caseRowAmount(entry: ReconciliationCase): string {
  return renderAmount(entry.amount, entry.currency);
}

/** SRI-01Q — All reconciliation cases. */
export function SriCasesBoard() {
  const [workflow, setWorkflow] = useState<ReconciliationWorkflow | "">("");
  const [search, setSearch] = useState("");
  const cases = useReconciliationCasesQuery(workflow === "" ? {} : { workflow });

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
      label: "Case",
      render: (entry) => {
        const id = caseIdOf(entry);
        return id ? (
          <Link href={`/dashboard/ap/reconciliation/cases/${encodeURIComponent(id)}`}>{entry.case_type}</Link>
        ) : (
          entry.case_type
        );
      },
    },
    { key: "supplier", label: "Supplier", render: (entry) => entry.supplier_name ?? "Not assigned" },
    {
      key: "workflow",
      label: "Area",
      render: (entry) =>
        entry.workflow ? RECONCILIATION_WORKFLOW_LABELS[entry.workflow] ?? entry.workflow : "Not stated",
    },
    { key: "amount", label: "Amount / value", render: (entry) => caseRowAmount(entry) },
    {
      key: "state",
      label: "State",
      render: (entry) => <StatusBadge tone={entry.can_apply || entry.can_close ? "error" : "neutral"}>{entry.amount_state.replaceAll("_", " ")}</StatusBadge>,
    },
  ];

  return (
    <BoardPage
      title="All reconciliation cases"
      subtitle="One case list across the four areas. A case is evidence under review, not a financial action."
      footer={
        <BoardActionBar>
          <BoardSecondaryAction disabled title="Needs the typed import contract">
            Import evidence
          </BoardSecondaryAction>
          <BoardPrimaryAction onClick={() => window.location.assign("/dashboard/ap/reconciliation")}>
            Back to overview
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Overview", href: "/dashboard/ap/reconciliation" }}
    >
      <div className="sp-filter-row sp-filter-row--extra">
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="Case, supplier or reference"
          label="Search reconciliation cases"
        />
        <SelectField
          label="Area"
          name="workflow"
          value={workflow}
          options={WORKFLOW_TABS.map((tab) => ({ value: tab.workflow, label: tab.label }))}
          onChange={(event) => setWorkflow(event.target.value as ReconciliationWorkflow | "")}
        />
      </div>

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

      <Pagination page={1} pageCount={1} onPrevious={() => undefined} onNext={() => undefined} busy />
    </BoardPage>
  );
}

/** SRI-02 — Advances & pro forma requests. */
export function SriAdvancesBoard() {
  const cases = useReconciliationCasesQuery({ workflow: "supplier_advances" });
  const overview = useReconciliationOverviewQuery({});
  const requested = overview.data?.buckets?.requested_not_paid_advances ?? null;
  const unapplied = overview.data?.buckets?.unapplied_advances ?? null;

  const rows = cases.data?.cases ?? [];
  const columns: Column<ReconciliationCase>[] = [
    {
      key: "case",
      label: "Reference",
      render: (entry) => {
        const id = caseIdOf(entry);
        return id ? <Link href={`/dashboard/ap/reconciliation/advances/${encodeURIComponent(id)}`}>{entry.case_type}</Link> : entry.case_type;
      },
    },
    { key: "supplier", label: "Supplier / PO", render: (entry) => entry.supplier_name ?? "Not assigned" },
    { key: "type", label: "Type", render: (entry) => String((entry.details as { kind?: string } | undefined)?.kind ?? entry.case_type), },
    { key: "amount", label: "Amount", render: (entry) => caseRowAmount(entry) },
    { key: "state", label: "State", render: (entry) => entry.amount_state.replaceAll("_", " ") },
  ];

  return (
    <BoardPage
      title="Advances & pro forma requests"
      subtitle="A requested deposit, a recorded advance, an unapplied advance and a final bill are four different facts."
      footer={
        <BoardActionBar>
          <BoardSecondaryAction disabled title="Needs the typed import contract">
            Import deposit evidence
          </BoardSecondaryAction>
          <BoardPrimaryAction onClick={() => window.location.assign("/dashboard/ap/reconciliation")}>Back to overview</BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Overview", href: "/dashboard/ap/reconciliation" }}
    >
      <BoardCardGrid>
        <BoardSummaryCard
          icon="wallet"
          tone="blue"
          title="Requested (not paid)"
          value={cardFigure(requested).value}
          figure
        />
        <BoardSummaryCard
          icon="wallet"
          tone="amber"
          title="Recorded unapplied"
          value={cardFigure(unapplied).value}
          figure
        />
      </BoardCardGrid>

      <SriNote>
        A request is not cash and a recorded payment is not a cleared balance. The two cards are separate measures and
        are never added together.
      </SriNote>

      {cases.isLoading ? (
        <LoadingState title="Reading advance evidence" />
      ) : cases.isError ? (
        <UnavailableDataState title="Advance evidence could not be read" />
      ) : rows.length === 0 ? (
        <SriNote>No advance case is returned for this workspace.</SriNote>
      ) : (
        <DataTable columns={columns} rows={rows} rowKey={(entry) => caseIdOf(entry) ?? entry.case_type} />
      )}
    </BoardPage>
  );
}

/** SRI-04 — Expected credits & refunds. */
export function SriCreditsBoard() {
  const cases = useReconciliationCasesQuery({ workflow: "credits_and_refunds" });
  const overview = useReconciliationOverviewQuery({});
  const expected = overview.data?.buckets?.expected_credits_refunds ?? null;
  const refundEvidence = expected?.refund_evidence ?? null;
  const rows = cases.data?.cases ?? [];

  const columns: Column<ReconciliationCase>[] = [
    {
      key: "case",
      label: "Reference",
      render: (entry) => {
        const id = caseIdOf(entry);
        return id ? <Link href={`/dashboard/ap/reconciliation/credits/${encodeURIComponent(id)}`}>{entry.case_type}</Link> : entry.case_type;
      },
    },
    { key: "supplier", label: "Supplier", render: (entry) => entry.supplier_name ?? "Not assigned" },
    { key: "amount", label: "Amount", render: (entry) => caseRowAmount(entry) },
    { key: "state", label: "State", render: (entry) => entry.amount_state.replaceAll("_", " ") },
  ];

  return (
    <BoardPage
      title="Expected credits & refunds"
      subtitle="A supplier promise, a booked credit note and received cash are three different facts."
      footer={
        <BoardActionBar>
          <BoardSecondaryAction disabled title="Booked credits live on the supplier record">
            View booked credits
          </BoardSecondaryAction>
          <BoardPrimaryAction onClick={() => window.location.assign("/dashboard/ap/reconciliation/credits/new")}>
            Record expected credit
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Record claim", href: "/dashboard/ap/reconciliation/credits/new" }}
    >
      <BoardCardGrid>
        <BoardSummaryCard icon="recon" tone="lilac" title="Expected credits" value={cardFigure(expected).value} figure />
        <BoardSummaryCard icon="wallet" tone="blue" title="Refund pending" value={cardFigure(refundEvidence).value} figure />
      </BoardCardGrid>

      <SriNote tone={bucketState(expected) === "unavailable" ? "warning" : "neutral"}>
        <strong>Expected credits: {bucketState(expected).replaceAll("_", " ")}. </strong>
        {expected?.note ??
          "A booked credit note is not an expected credit, and no refund request, confirmation or cash evidence is inferred from credit events."}
      </SriNote>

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
    </BoardPage>
  );
}

/** SRI-06 — Delivery versus invoicing. */
export function SriDeliveryBoard() {
  const overview = useReconciliationOverviewQuery({});
  const cases = useReconciliationCasesQuery({ workflow: "delivery_vs_invoice" });
  const buckets = overview.data?.buckets ?? {};

  const measures = exposureMeasures(
    {
      received_not_invoiced: bucketAmounts(buckets.received_not_invoiced ?? null)[0]?.amount ?? null,
      invoiced_not_received: bucketAmounts(buckets.invoiced_not_received ?? null)[0]?.amount ?? null,
      open_commitments: bucketAmounts(buckets.open_commitments ?? null)[0]?.amount ?? null,
    },
    bucketAmounts(buckets.received_not_invoiced ?? null)[0]?.currency ?? null,
    {
      received_not_invoiced: bucketState(buckets.received_not_invoiced ?? null),
      invoiced_not_received: bucketState(buckets.invoiced_not_received ?? null),
      open_commitments: bucketState(buckets.open_commitments ?? null),
    },
  );

  const rows = cases.data?.cases ?? [];
  const columns: Column<ReconciliationCase>[] = [
    {
      key: "case",
      label: "Reference",
      render: (entry) => {
        const id = caseIdOf(entry);
        return id ? <Link href={`/dashboard/ap/reconciliation/delivery/${encodeURIComponent(id)}`}>{entry.case_type}</Link> : entry.case_type;
      },
    },
    { key: "supplier", label: "Supplier / PO", render: (entry) => entry.supplier_name ?? entry.purchase_order_id ?? "Not assigned" },
    { key: "amount", label: "Amount / value", render: (entry) => caseRowAmount(entry) },
    { key: "state", label: "State", render: (entry) => entry.amount_state.replaceAll("_", " ") },
  ];

  const syntheticEstimate = advancePosition({
    advance_id: "SYN-GRN",
    currency: SYNTHETIC_ADVANCE.currency,
    recorded_amount: null,
    applications: [],
  });

  return (
    <BoardPage
      title="Delivery versus invoicing"
      subtitle="Received not invoiced, invoiced not received and open commitments are separate measures. They are never added together."
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/purchase-orders">
            Open procurement evidence
          </BoardLinkAction>
          <BoardPrimaryAction onClick={() => window.location.assign("/dashboard/ap/reconciliation/cases?workflow=delivery_vs_invoice")}>
            Investigate selected variance
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Overview", href: "/dashboard/ap/reconciliation" }}
    >
      <BoardCardGrid>
        {measures.map((measure) => (
          <BoardSummaryCard
            key={measure.category}
            icon="cube"
            tone={measure.amount === null ? "neutral" : "amber"}
            title={measure.label}
            value={measure.amount === null ? "—" : `${measure.currency ?? ""} ${measure.amount}`.trim()}
            figure
          />
        ))}
      </BoardCardGrid>

      <SriNote>
        Each figure is an estimate of accepted delivery value or invoice value without a receipt. None of them is an
        accrual, and the existing accrual state is <strong>unknown</strong> unless the service names an accrual source.
      </SriNote>

      {syntheticEstimate.exact ? null : null}

      {cases.isLoading ? (
        <LoadingState title="Reading delivery evidence" />
      ) : cases.isError ? (
        <UnavailableDataState title="Delivery evidence could not be read" />
      ) : rows.length === 0 ? (
        <SriNote>No delivery-versus-invoice case is returned for this workspace.</SriNote>
      ) : (
        <DataTable columns={columns} rows={rows} rowKey={(entry) => caseIdOf(entry) ?? entry.case_type} />
      )}
    </BoardPage>
  );
}

/** SRI-08 — Supplier statements. */
export function SriStatementsBoard() {
  const statements = useReconciliationStatementsQuery({});
  const unavailable = !statements.data || statements.data.status !== "ok";
  const lines = Array.isArray(statements.data?.statements) ? statements.data?.statements ?? [] : [];

  return (
    <BoardPage
      title="Supplier statements"
      subtitle="Compare the supplier statement with the ledger on one scope and period. No statement is imported automatically."
      footer={
        <BoardActionBar>
          <BoardSecondaryAction disabled title="Statements are not readable yet">
            View prior statements
          </BoardSecondaryAction>
          <BoardPrimaryAction disabled title="Needs the statement import contract">
            Import statement
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Contract", href: "/dashboard/ap/reconciliation" }}
    >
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
      ) : (
        <>
          <SriNote>
            {lines.length === 0
              ? "The service returned an empty statement list."
              : `${lines.length} statement line${lines.length === 1 ? "" : "s"} returned.`}
          </SriNote>
          <SriFacts
            facts={[
              { label: "Discrepancy state", value: bucketState(statements.data?.discrepancies ?? null).replaceAll("_", " ") },
              { label: "FX / USD fallback", value: "disabled — a currency is never converted" },
            ]}
          />
        </>
      )}
    </BoardPage>
  );
}

/** SRI-10 — Month-end close checklist. */
export function SriCloseBoard() {
  const checklist = useReconciliationCloseChecklistQuery({});
  const data = checklist.data;
  const families = Object.entries(data?.checklist ?? {});

  function familyCount(entry: Record<string, unknown>): string {
    const count = entry.unresolved_count;
    if (typeof count === "number") return String(count);
    const state = typeof entry.state === "string" ? entry.state.replaceAll("_", " ") : "unavailable";
    return state;
  }

  return (
    <BoardPage
      title="Month-end close checklist"
      subtitle="Close readiness is a review checklist, not an accounting period lock."
      footer={
        <BoardActionBar>
          <BoardSecondaryAction disabled title="Needs the close-evidence contract">
            Mark checklist reviewed
          </BoardSecondaryAction>
          <BoardLinkAction href="/dashboard/ap/reconciliation/cases">Review next unresolved item</BoardLinkAction>
          <BoardPrimaryAction disabled title="The export is a read on the mounted contract only">
            Export close pack
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Next item", href: "/dashboard/ap/reconciliation/cases" }}
    >
      {checklist.isLoading ? (
        <LoadingState title="Reading the close checklist" />
      ) : checklist.isError || !data ? (
        <UnavailableDataState title="The close checklist could not be read" />
      ) : (
        <>
          <BoardCardGrid>
            <BoardSummaryCard
              icon="recon"
              tone="amber"
              title="Accounting period lock"
              value={data.accounting_period_lock ? "Locked" : "Not locked — this is a checklist"}
            />
            <BoardSummaryCard
              icon="wallet"
              tone="blue"
              title="Close readiness"
              value={data.close_readiness_is_checklist_not_period_lock ? "Review checklist" : "Unstated"}
            />
          </BoardCardGrid>

          <SriNote>
            <strong>This is not a period lock.</strong> The checklist cannot close a period and cannot post a journal;
            unresolved evidence stays unresolved and is never shown as zero.
          </SriNote>

          <SriPanel title="Unresolved evidence by family" note="Each family is its own measure and is not totalled.">
            <SriFacts
              facts={families.map(([family, entry]) => ({
                label: family.replaceAll("_", " "),
                value: `${familyCount(entry as Record<string, unknown>)} · ${String((entry as Record<string, unknown>).state ?? "unavailable")}`,
                figure: true,
              }))}
            />
          </SriPanel>
        </>
      )}
    </BoardPage>
  );
}
