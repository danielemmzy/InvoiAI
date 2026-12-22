"use client";

// AP Exceptions — /dashboard/ap/exceptions
//
// Composition: Kevin's Consistent Customer Desktop p11 / p9 — eyebrow + title
// with the Filters action, the canonical AP tab strip, four authoritative KPI
// cards, the "Open exceptions by type" chart, the Breakdown card and the
// "Needs attention" work list. The approved waiver disclosure (p23) stays an
// inline disclosure inside each row so the affected invoice, the reason field,
// the confirmation and the consequential controls remain visible and reachable
// on desktop and mobile without horizontal scrolling.

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useAPActionAccess, useAPExceptions, useAPWorkflowAction } from "@/hooks/useAP";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { AlertTriangle, ArrowRight, Check, CheckCircle2, ChevronDown, Loader2, ShieldCheck } from "lucide-react";
import type { APException } from "@/api/ap";
import { apActionMessage, canWaiveException, createAPActionGate } from "@/lib/ap-actions";

import PageHeading from "@/components/stitch/PageHeading";
import { AP_TABS } from "@/components/stitch/ap/apTabs";
import { buildExceptionProcessingHref } from "@/lib/apExceptionNavigation";
import styles from "./ExceptionsPage.module.css";

// One shared formatter for money and dates across the AP surfaces
// (`src/lib/money.ts`); an unreported currency is labelled, never guessed.
import { money as formatMoney } from "@/lib/money";

const money = (value?: number | string | null, currency?: string | null) => formatMoney(value, currency);

function dateTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}

/**
 * The approved frame groups the queue into Match / Coding / Other. The grouping
 * is derived from the API's own exception type vocabulary and is used only for
 * the chart and the KPI counts — the row itself always shows the API's type.
 */
const CODING_TYPES = ["gl_coding_required", "missing_gl_code", "invalid_tax", "budget_exceeded"];
const MATCH_TYPES = [
  "po_mismatch",
  "price_mismatch",
  "quantity_mismatch",
  "amount_exceeds_po",
  "missing_po",
  "missing_receipt",
  "matching_variance",
  "match_exception",
];

function groupOf(type: string): "Match" | "Coding" | "Other" {
  if (CODING_TYPES.includes(type)) return "Coding";
  if (MATCH_TYPES.includes(type)) return "Match";
  return "Other";
}

const CLOSED_STATUSES = ["resolved", "waived"];

const severityTone = (severity?: string | null) => {
  const value = (severity || "").toLowerCase();
  if (value === "high" || value === "critical") return "error";
  if (value === "medium" || value === "warning") return "warn";
  return "neutral";
};

const titleOf = (exception: APException) =>
  exception.title || exception.exception_type.replaceAll("_", " ");

const labelOf = (value: string) => value.replaceAll("_", " ");

export default function ExceptionsPage() {
  const q = useAPExceptions();
  const access = useAPActionAccess(true);
  const resolve = useAPWorkflowAction("resolve");
  const waiver = useAPWorkflowAction("waive");
  const gate = useRef(createAPActionGate());
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<Record<string, "resolve" | "waive" | undefined>>({});
  const [feedback, setFeedback] = useState<{ workspace?: string; text: string } | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [severityFilter, setSeverityFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");

  const exceptions = useMemo(() => (Array.isArray(q.data) ? q.data : []), [q.data]);

  const counts = useMemo(() => {
    const open = exceptions.filter((item) => !CLOSED_STATUSES.includes(item.status));
    return {
      open: open.length,
      urgent: open.filter((item) => ["high", "critical"].includes((item.severity || "").toLowerCase())).length,
      match: open.filter((item) => groupOf(item.exception_type) === "Match").length,
      coding: open.filter((item) => groupOf(item.exception_type) === "Coding").length,
    };
  }, [exceptions]);

  const chartData = useMemo(
    () => [
      { name: "Match", value: counts.match },
      { name: "Coding", value: counts.coding },
      { name: "Other", value: counts.open - counts.match - counts.coding },
    ],
    [counts],
  );

  const breakdown = useMemo(() => {
    const byType = new Map<string, number>();
    for (const item of exceptions) {
      if (CLOSED_STATUSES.includes(item.status)) continue;
      byType.set(item.exception_type, (byType.get(item.exception_type) ?? 0) + 1);
    }
    return Array.from(byType.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([type, count]) => ({ type, count }));
  }, [exceptions]);

  const typeOptions = useMemo(
    () => Array.from(new Set(exceptions.map((item) => item.exception_type))).sort(),
    [exceptions],
  );

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return exceptions.filter((item) => {
      if (statusFilter && item.status !== statusFilter) return false;
      if (severityFilter && (item.severity || "").toLowerCase() !== severityFilter) return false;
      if (typeFilter && item.exception_type !== typeFilter) return false;
      if (!needle) return true;
      const haystack = [
        item.title,
        item.message,
        item.description,
        item.exception_type,
        item.document?.document_number,
        item.document?.vendor_name,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [exceptions, search, statusFilter, severityFilter, typeFilter]);

  const filtersActive = !!(search.trim() || statusFilter || severityFilter || typeFilter);

  function clearFilters() {
    setSearch("");
    setStatusFilter("");
    setSeverityFilter("");
    setTypeFilter("");
  }

  async function act(exception: APException, waive = false) {
    const key = `${access.workspace}:${exception.id}`;
    const note = (notes[key] || "").trim();
    // A denied permission is not a validation error: refuse silently, the notice explains why.
    if (waive ? !access.canWaive : !access.canManage) return;
    if (waive && !canWaiveException(exception.exception_type, note, exception.severity)) return;
    await gate.current.run(key, async () => {
      setBusy((state) => ({ ...state, [key]: waive ? "waive" : "resolve" }));
      try {
        const result = await (waive ? waiver : resolve).execute({
          documentId: exception.document_id,
          exceptionId: exception.id,
          exceptionType: exception.exception_type,
          note,
        });
        if (result) {
          setFeedback({
            workspace: access.workspace,
            text: apActionMessage(waive ? "waive" : "resolve", result),
          });
        }
      } catch {
        // The mutation already reports the failure; keep the note so it can be retried.
      } finally {
        setBusy((state) => ({ ...state, [key]: undefined }));
      }
    });
  }

  function invoiceHref(exception: APException) {
    const returnTo =
      typeof window === "undefined"
        ? "/dashboard/ap/exceptions"
        : `${window.location.pathname}${window.location.search}`;
    return buildExceptionProcessingHref(exception.document_id, exception.id, returnTo);
  }

  const filterButton = (
    <button
      type="button"
      className="sk-btn sk-btn--secondary"
      onClick={() => setFiltersOpen((open) => !open)}
      aria-expanded={filtersOpen}
    >
      <span className="sk-i sk-i-16">tune</span>
      Filters
    </button>
  );

  const filterPanel = filtersOpen ? (
    <section className={`sk-card ${styles.filterPanel}`} aria-label="Exception filters">
      <div className="sk-filters">
        <div className="sk-field sk-field--search">
          <span className="sk-i">search</span>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search supplier, invoice or exception"
            aria-label="Search exceptions"
          />
        </div>
        <div className="sk-field sk-field--select">
          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            aria-label="Filter by exception status"
          >
            <option value="">All statuses</option>
            {Array.from(new Set(exceptions.map((item) => item.status))).map((status) => (
              <option key={status} value={status}>
                {labelOf(status)}
              </option>
            ))}
          </select>
          <span className="sk-i sk-select-caret">expand_more</span>
        </div>
        <div className="sk-field sk-field--select">
          <select
            value={severityFilter}
            onChange={(event) => setSeverityFilter(event.target.value)}
            aria-label="Filter by severity"
          >
            <option value="">All severities</option>
            {Array.from(new Set(exceptions.map((item) => (item.severity || "").toLowerCase())))
              .filter(Boolean)
              .map((severity) => (
                <option key={severity} value={severity}>
                  {labelOf(severity)}
                </option>
              ))}
          </select>
          <span className="sk-i sk-select-caret">expand_more</span>
        </div>
        <div className="sk-field sk-field--select">
          <select
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value)}
            aria-label="Filter by exception type"
          >
            <option value="">All types</option>
            {typeOptions.map((type) => (
              <option key={type} value={type}>
                {labelOf(type)}
              </option>
            ))}
          </select>
          <span className="sk-i sk-select-caret">expand_more</span>
        </div>
        <div className="sk-field sk-field--pair">
          <button
            type="button"
            className="sk-btn sk-btn--secondary"
            onClick={clearFilters}
            disabled={!filtersActive}
          >
            <span className="sk-i sk-i-16">restart_alt</span>
            Clear filters
          </button>
        </div>
      </div>
    </section>
  ) : null;

  const notices = (
    <>
      {feedback && feedback.workspace === access.workspace && (
        <div className={styles.feedback} role="status">
          {feedback.text}
        </div>
      )}
      {access.isError && (
        <div className={styles.feedback} role="alert">
          Workspace AP permissions could not be loaded, so actions are disabled. Refresh to try again.
        </div>
      )}
      {!access.isLoading && !access.canManage && (
        <div className={styles.feedback}>
          Finance management permission is required to resolve exceptions.
        </div>
      )}
      {access.canApprove && !access.canWaive && (
        <div className={styles.feedback}>
          A fresh financial MFA check is required to waive an exception.{" "}
          <Link href="/mfa?step_up=1">Verify MFA</Link>
        </div>
      )}
    </>
  );

  const rows = (
    <div className={styles.list}>
      {filtered.map((exception) => {
        const doc = exception.document;
        const actionKey = `${access.workspace}:${exception.id}`;
        const isBusy = !!busy[actionKey];
        const closed = CLOSED_STATUSES.includes(exception.status);
        const canWaive =
          access.canWaive && canWaiveException(exception.exception_type, notes[actionKey] ?? "", exception.severity);
        const title = titleOf(exception);
        const description = exception.description || exception.message;
        const isCoding = exception.exception_type === "gl_coding_required";
        const noteId = `exception-note-${exception.id}`;
        return (
          <article className={styles.row} key={exception.id} aria-labelledby={`exception-title-${exception.id}`}>
            <div className={styles.rowHead}>
              <span className={styles.rowIcon} aria-hidden="true">
                <AlertTriangle size={16} />
              </span>
              <div className={styles.rowText}>
                <span className={styles.rowTitle} id={`exception-title-${exception.id}`}>
                  {title}
                </span>
                <span className={styles.rowSub}>
                  {doc?.vendor_name || "Vendor unavailable"} ·{" "}
                  {doc?.document_number || doc?.file_name || exception.document_id.slice(0, 8)}
                </span>
                {description && <p className={styles.rowDesc}>{description}</p>}
                {(exception.expected_value != null ||
                  exception.actual_value != null ||
                  exception.variance != null) && (
                  <span className={styles.rowSub}>
                    {exception.expected_value != null ? `Expected ${exception.expected_value}` : null}
                    {exception.actual_value != null ? ` · Actual ${exception.actual_value}` : null}
                    {exception.variance != null ? ` · Variance ${exception.variance}` : null}
                  </span>
                )}
              </div>
              <div className={styles.rowMeta}>
                <span className={`sk-badge sk-badge--${severityTone(exception.severity)}`}>
                  {exception.severity || "Review"}
                </span>
                <span className="sk-badge sk-badge--neutral">{labelOf(exception.status)}</span>
                <span className={styles.rowAmount}>{money(doc?.total_amount, doc?.currency)}</span>
                <span className={styles.rowSub}>{dateTime(exception.created_at)}</span>
              </div>
            </div>
            <div className={styles.rowActions}>
              <Link className="sk-btn sk-btn--secondary" href={invoiceHref(exception)}>
                Review invoice
                <span aria-hidden="true" className="sk-i sk-i-16">
                  arrow_forward
                </span>
              </Link>
              <details className={styles.disclosure}>
                <summary aria-label={`Resolve or waive ${title}`}>
                  <span>Resolve / waive</span>
                  <ChevronDown size={14} aria-hidden="true" />
                </summary>
                <div className={styles.panel}>
                  <label htmlFor={noteId}>{isCoding ? "Resolution note" : "Reason or resolution note"}</label>
                  <textarea
                    id={noteId}
                    rows={2}
                    value={notes[actionKey] ?? ""}
                    onChange={(event) =>
                      setNotes((state) => ({ ...state, [actionKey]: event.target.value }))
                    }
                    placeholder={
                      isCoding
                        ? "Describe the coding correction…"
                        : "Required when waiving (at least 10 characters)"
                    }
                    disabled={isBusy || closed || (!access.canManage && !access.canApprove)}
                  />
                  {exception.resolution_note && (
                    <p className={styles.panelNote}>Previous note: {exception.resolution_note}</p>
                  )}
                  {isCoding && (
                    <p className={styles.panelNote}>
                      GL coding exceptions must be corrected with valid account coding; they cannot be waived.
                    </p>
                  )}
                  <div className={styles.panelButtons}>
                    <button
                      type="button"
                      className={styles.primaryButton}
                      disabled={isBusy || closed || !access.canManage}
                      onClick={() => void act(exception, false)}
                    >
                      {busy[actionKey] === "resolve" ? (
                        <Loader2 size={14} className="spin" />
                      ) : (
                        <Check size={14} aria-hidden="true" />
                      )}
                      Resolve after correction
                    </button>
                    {!isCoding && (
                      <button
                        type="button"
                        className={styles.quietButton}
                        disabled={isBusy || closed || !canWaive}
                        onClick={() => void act(exception, true)}
                      >
                        {busy[actionKey] === "waive" ? (
                          <Loader2 size={14} className="spin" />
                        ) : (
                          <ShieldCheck size={14} aria-hidden="true" />
                        )}
                        Waive with reason
                      </button>
                    )}
                  </div>
                </div>
              </details>
            </div>
          </article>
        );
      })}
    </div>
  );

  const states = q.isLoading ? (
    <div className="sk-card" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <div key={i} style={{ padding: "14px 0" }}>
          <div className="sk-skeleton" style={{ height: 14, width: `${46 + i * 9}%` }} />
          <div className="sk-skeleton" style={{ height: 12, width: "32%", marginTop: 8 }} />
        </div>
      ))}
    </div>
  ) : q.isError ? (
    <div className="sk-card">
      <div className="sk-state" role="alert">
        <div className="sk-state-icon sk-state-icon--error">
          <span className="sk-i">cloud_off</span>
        </div>
        <div className="sk-state-title">Couldn’t load exceptions</div>
        <div className="sk-state-body">
          The exception queue did not answer. No exception was waived or resolved.
        </div>
        <button type="button" className="sk-btn sk-btn--primary" onClick={() => void q.refetch()}>
          <span className="sk-i sk-i-16">refresh</span>
          Retry
        </button>
      </div>
    </div>
  ) : exceptions.length === 0 ? (
    <div className="sk-card">
      <div className="sk-state">
        <div className="sk-state-icon">
          <CheckCircle2 size={22} aria-hidden="true" />
        </div>
        <div className="sk-state-title">No active exceptions</div>
        <div className="sk-state-body">New issues will appear here when an invoice needs attention.</div>
      </div>
    </div>
  ) : filtered.length === 0 ? (
    <div className="sk-card">
      <div className="sk-state">
        <div className="sk-state-icon">
          <span className="sk-i">inbox</span>
        </div>
        <div className="sk-state-title">No exceptions match these filters</div>
        <div className="sk-state-body">Clear the filters to see the whole open queue.</div>
        <button type="button" className="sk-btn sk-btn--secondary" onClick={clearFilters}>
          <span className="sk-i sk-i-16">restart_alt</span>
          Clear filters
        </button>
      </div>
    </div>
  ) : null;

  return (
    <div className="sk-canvas sk-canvas--wq">
      {/* ── Desktop composition ─────────────────────────────── */}
      <div className="sk-desktop-only">
        <PageHeading
          eyebrow="FINANCE WORKSPACE"
          title="AP Exceptions"
          note="Resolve what blocks a clean invoice, before it reaches payment."
          actions={filterButton}
        />

        <div className="sk-tabs" role="tablist" aria-label="Accounts payable">
          <div className="sk-tab-group sk-tab-group--4">
            {AP_TABS.map((t) => (
              <Link
                key={t.key}
                href={t.href}
                role="tab"
                aria-selected={t.key === "exceptions"}
                className={`sk-tab${t.key === "exceptions" ? " sk-tab--active" : ""}`}
              >
                {t.label}
              </Link>
            ))}
          </div>
          <span className="sk-tabs-note">
            {filtersActive ? `${filtered.length} of ${exceptions.length} shown` : "Exception queue"}
          </span>
        </div>

        {filterPanel}
        {notices}

        <div className="sk-kpis">
          <div className="sk-card">
            <div className="sk-kpi-top">
              <div>
                <span className="sk-kpi-label">Open exceptions</span>
                <div className="sk-kpi-value">
                  <span className="sk-amount-lg">{q.isLoading || q.isError ? "—" : counts.open}</span>
                </div>
              </div>
              <div className="sk-kpi-icon">
                <span className="sk-i">rule</span>
              </div>
            </div>
            <div className="sk-kpi-foot">
              <span>Current workspace</span>
            </div>
          </div>

          <div className="sk-card">
            <div className="sk-kpi-top">
              <div>
                <span className="sk-kpi-label">Urgent</span>
                <div className="sk-kpi-value">
                  <span className="sk-amount-lg">{q.isLoading || q.isError ? "—" : counts.urgent}</span>
                </div>
              </div>
              <div
                className="sk-kpi-icon"
                style={{ background: "var(--sk-warning-bg)", color: "var(--sk-warning-text)" }}
              >
                <span className="sk-i">shield</span>
              </div>
            </div>
            <div className="sk-kpi-foot">
              <span>Subset of open</span>
            </div>
          </div>

          <div className="sk-card">
            <div className="sk-kpi-top">
              <div>
                <span className="sk-kpi-label">PO mismatch</span>
                <div className="sk-kpi-value">
                  <span className="sk-amount-lg">{q.isLoading || q.isError ? "—" : counts.match}</span>
                </div>
              </div>
              <div className="sk-kpi-icon">
                <span className="sk-i">inventory_2</span>
              </div>
            </div>
            <div className="sk-kpi-foot">
              <span>Open exceptions</span>
            </div>
          </div>

          <div className="sk-card">
            <div className="sk-kpi-top">
              <div>
                <span className="sk-kpi-label">Coding issues</span>
                <div className="sk-kpi-value">
                  <span className="sk-amount-lg">{q.isLoading || q.isError ? "—" : counts.coding}</span>
                </div>
              </div>
              <div className="sk-kpi-icon">
                <span className="sk-i">list_alt</span>
              </div>
            </div>
            <div className="sk-kpi-foot">
              <span>Open exceptions</span>
            </div>
          </div>
        </div>

        <div className="sk-wq-row">
          <section className="sk-card sk-chart-card" aria-label="Open exceptions by type">
            <div className="sk-chart-head">
              <div>
                <div className="sk-chart-title">Open exceptions by type</div>
                <div className="sk-chart-legend">Open cases</div>
              </div>
              <span className="sk-chart-period">Current</span>
            </div>
            <div className="sk-chart-body">
              {q.isLoading ? (
                <div className="sk-skeleton" style={{ height: "100%" }} />
              ) : q.isError ? (
                <div className="sk-chart-empty">Exception mix could not be loaded.</div>
              ) : counts.open === 0 ? (
                <div className="sk-chart-empty">No open exceptions to chart.</div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="#e6ecf7" />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 10, fill: "#546484" }}
                      axisLine={false}
                      tickLine={false}
                      interval={0}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: "#546484" }}
                      axisLine={false}
                      tickLine={false}
                      width={28}
                      allowDecimals={false}
                    />
                    <Bar dataKey="value" name="Open cases" fill="var(--sk-accent)" radius={[4, 4, 0, 0]} barSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </section>

          <section className="sk-card" aria-label="Breakdown">
            <div className="sk-chart-head">
              <div className="sk-chart-title">Breakdown</div>
            </div>
            {q.isLoading ? (
              <div className="sk-skeleton" style={{ height: 80, marginTop: 10 }} />
            ) : breakdown.length === 0 ? (
              <div className="sk-chart-empty">Nothing open to break down.</div>
            ) : (
              <div>
                {breakdown.map((entry) => (
                  <div
                    key={entry.type}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      padding: "10px 0",
                      borderTop: "1px solid var(--sk-border-subtle)",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div className={styles.rowTitle}>{labelOf(entry.type)}</div>
                      <div className={styles.rowSub}>
                        {entry.count} open {entry.count === 1 ? "exception" : "exceptions"}
                      </div>
                    </div>
                    <span className="sk-badge sk-badge--primary">Open</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <section className="sk-panel" id="needs-attention" aria-label="Needs attention">
          <div className="sk-worklist-head">
            <span className="sk-worklist-title">Needs attention</span>
            <span className="sk-result-count">
              {q.isLoading || q.isError ? "—" : `${filtered.length} shown`}
            </span>
          </div>
          {states ?? rows}
        </section>
      </div>

      {/* ── Mobile composition ──────────────────────────────── */}
      <div className="sk-mobile-only">
        <div className="sk-mobile-head">
          <h1 className="sk-headline-md">AP Exceptions</h1>
          {filterButton}
        </div>

        <div className="sk-mobile-tabs" role="tablist" aria-label="Accounts payable">
          {AP_TABS.map((t) => (
            <Link
              key={t.key}
              href={t.href}
              role="tab"
              aria-selected={t.key === "exceptions"}
              className={`sk-tab${t.key === "exceptions" ? " sk-tab--active" : ""}`}
            >
              {t.label}
            </Link>
          ))}
        </div>

        {filterPanel}
        {notices}

        <div className="sk-mobile-kpi-pair">
          <section aria-label="Open exceptions" className="sk-card sk-mobile-kpi">
            <span className="sk-kpi-label">Open exceptions</span>
            <div className="sk-kpi-value">
              <span className="sk-amount-lg">{q.isLoading || q.isError ? "—" : counts.open}</span>
            </div>
          </section>
          <section aria-label="Urgent" className="sk-card sk-mobile-kpi">
            <span className="sk-kpi-label">Urgent</span>
            <div className="sk-kpi-value">
              <span className="sk-amount-lg">{q.isLoading || q.isError ? "—" : counts.urgent}</span>
            </div>
          </section>
          <section aria-label="PO mismatch" className="sk-card sk-mobile-kpi">
            <span className="sk-kpi-label">PO mismatch</span>
            <div className="sk-kpi-value">
              <span className="sk-amount-lg">{q.isLoading || q.isError ? "—" : counts.match}</span>
            </div>
          </section>
          <section aria-label="Coding issues" className="sk-card sk-mobile-kpi">
            <span className="sk-kpi-label">Coding issues</span>
            <div className="sk-kpi-value">
              <span className="sk-amount-lg">{q.isLoading || q.isError ? "—" : counts.coding}</span>
            </div>
          </section>
        </div>

        <section className="sk-card sk-chart-card" aria-label="Open exceptions by type">
          <div className="sk-chart-head">
            <div>
              <div className="sk-chart-title">Open exceptions by type</div>
              <div className="sk-chart-legend">Open cases</div>
            </div>
          </div>
          <div className="sk-chart-body">
            {q.isLoading ? (
              <div className="sk-skeleton" style={{ height: "100%" }} />
            ) : q.isError ? (
              <div className="sk-chart-empty">Exception mix could not be loaded.</div>
            ) : counts.open === 0 ? (
              <div className="sk-chart-empty">No open exceptions to chart.</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="#e6ecf7" />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 10, fill: "#546484" }}
                    axisLine={false}
                    tickLine={false}
                    interval={0}
                  />
                  <YAxis
                    tick={{ fontSize: 10, fill: "#546484" }}
                    axisLine={false}
                    tickLine={false}
                    width={28}
                    allowDecimals={false}
                  />
                  <Bar dataKey="value" name="Open cases" fill="var(--sk-accent)" radius={[4, 4, 0, 0]} barSize={24} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        <section className="sk-panel" aria-label="Needs attention">
          <div className="sk-worklist-head">
            <span className="sk-worklist-title">Needs attention</span>
            <span className="sk-result-count">
              {q.isLoading || q.isError ? "—" : `${filtered.length} shown`}
            </span>
          </div>
          {states ?? rows}
        </section>
      </div>
    </div>
  );
}
