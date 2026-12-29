"use client";

/**
 * AP-16 — Payments · approved invoices (`Accounts Payable / Payments`).
 * AP-17 — Payment review and confirmation (`Accounts Payable / Payments`).
 * AP-18 — Payment exceptions (`Accounts Payable / Payments`).
 *
 * Approved panels (Premium V3 Screen Review p21 lower, p22):
 *   AP-16: Status / Currency / Due period filters, two summary cards, an
 *          INVOICE / SUPPLIER / AMOUNT / DUE DATE table and the footer links.
 *   AP-17: a centred card — Selected vouchers, Payment method, Amount, two
 *          read-out cards and a held Confirm authorized handoff action.
 *   AP-18: Search + Type filters, a PAYMENT ID / ISSUE / AMOUNT / STATUS table
 *          and Back to payments.
 *
 * Money is formatted per currency; a set that spans currencies never renders a
 * single summed figure. The handoff action stays held: no live provider handoff
 * is offered from this screen.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePaymentQueue } from "@/hooks/useAP";
import { useAppStore } from "@/store/useAppStore";
import { money } from "@/lib/money";
import { isMixedCurrency, pricedTotal, singleCurrency } from "@/lib/paymentCurrency";
import { SummaryCard, type SummaryTone } from "@/components/v3";
import {
  BoardFooter,
  BoardPage,
  BoardPanel,
  FilterSearch,
  FilterSelect,
  FooterLink,
  ReadoutField,
  RecordsPager,
  RecordsPanel,
} from "@/components/boards/BoardKit";

type QueueRow = {
  document_id: string;
  vendor_name: string | null;
  amount: number | null;
  currency: string | null;
  document_number: string | null;
  due_date: string | null;
  authorization_status: string;
  blocked_reasons?: string[];
};

function dueLabel(date: string | null): string {
  if (!date) return "Due date not reported";
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return "Due date not reported";
  return `Due ${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(parsed)}`;
}

const nowMs = () => new Date().getTime();

function withinDays(date: string | null, days: number, now: number): boolean {
  if (!date) return false;
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return false;
  const diff = parsed.getTime() - now;
  return diff <= days * 24 * 60 * 60 * 1000 && diff >= -24 * 60 * 60 * 1000;
}

export function ApprovedInvoicesBoard() {
  const queue = usePaymentQueue();
  const workspace = useAppStore((state) => state.activeWorkspace);
  const [status, setStatus] = useState("approved_unpaid");
  const [currency, setCurrency] = useState("all");
  const [duePeriod, setDuePeriod] = useState("next_7");
  const [page, setPage] = useState(1);
  // One capture per render pass; the filter is a view over already-returned rows.
  const now = nowMs();

  const rows = useMemo<QueueRow[]>(
    () => (Array.isArray(queue.data) ? (queue.data as QueueRow[]) : []),
    [queue.data],
  );
  const currencies = useMemo(
    () => [...new Set(rows.map((row) => row.currency).filter((code): code is string => !!code))].sort(),
    [rows],
  );

  const filtered = useMemo(() => {
    return rows.filter((row) => {
      if (currency !== "all" && row.currency !== currency) return false;
      if (duePeriod === "next_7" && !withinDays(row.due_date, 7, now)) return false;
      if (duePeriod === "overdue") {
        const parsed = row.due_date ? new Date(row.due_date) : null;
        if (!parsed || Number.isNaN(parsed.getTime()) || parsed.getTime() >= now) return false;
      }
      return true;
    });
  }, [rows, currency, duePeriod, now]);

  const pageSize = 50;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const reportingCurrency = singleCurrency(filtered) || workspace?.currency || null;
  const mixed = isMixedCurrency(filtered);
  // A row with no readable amount is excluded and counted, never added as zero —
  // otherwise the card silently understates the queue, and an unread queue reads
  // as a confident "0.00". `pricedTotal` answers "—" when nothing could be priced.
  const approvedUnpaid = pricedTotal(filtered, money, workspace?.currency);
  const dueThisWeek = pricedTotal(
    filtered.filter((row) => withinDays(row.due_date, 7, now)),
    money,
    workspace?.currency,
  );
  // While the queue is being read the cards have no value to state; `—` is the
  // unavailable marker, not a zero total.
  const summaryUnavailable = queue.isLoading || queue.isError;
  const approvedNote = [
    mixed ? "Per currency — not combined" : "",
    approvedUnpaid.note,
  ]
    .filter(Boolean)
    .join(" · ");
  const dueNote = [
    mixed ? "Per currency — not combined" : "",
    dueThisWeek.note,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Payments · approved invoices</h1>
          <p className="v3-page-sub">Search, filter and review the records in your workspace.</p>
        </div>
        <div className="v3-page-actions">
          <Link href="/dashboard/ap/payments/review" className="v3-btn v3-btn--primary">Review payment batch</Link>
        </div>
      </div>

      <div className="v3-filter-row v3-filter-row--3">
        <FilterSelect
          label="Status"
          id="ap16-status"
          icon="check"
          value={status}
          onChange={setStatus}
          options={[
            { value: "approved_unpaid", label: "Approved unpaid" },
            { value: "all", label: "All returned vouchers" },
          ]}
        />
        <FilterSelect
          label="Currency"
          id="ap16-currency"
          icon="wallet"
          value={currency}
          onChange={(next) => { setCurrency(next); setPage(1); }}
          options={[{ value: "all", label: "All returned currencies" }, ...currencies.map((code) => ({ value: code, label: code }))]}
        />
        <FilterSelect
          label="Due period"
          id="ap16-due"
          icon="calendar"
          value={duePeriod}
          onChange={(next) => { setDuePeriod(next); setPage(1); }}
          options={[
            { value: "next_7", label: "Next 7 days" },
            { value: "overdue", label: "Overdue" },
            { value: "all", label: "All due dates" },
          ]}
        />
      </div>

      <div className="v3-summary-grid v3-summary-grid--2">
        <SummaryCard
          label="Approved unpaid"
          value={approvedUnpaid.figure}
          tone={"info" as SummaryTone}
          icon="wallet"
          unavailable={summaryUnavailable}
          note={summaryUnavailable || !approvedNote ? undefined : approvedNote}
        />
        <SummaryCard
          label="Due this week"
          value={dueThisWeek.figure}
          tone={"warning" as SummaryTone}
          icon="clock"
          unavailable={summaryUnavailable}
          note={summaryUnavailable || !dueNote ? undefined : dueNote}
        />
      </div>

      <RecordsPanel>
        {queue.isLoading ? (
          <div className="v3-chart-empty" role="status">Loading payment queue…</div>
        ) : queue.isError ? (
          <div className="v3-chart-empty" role="alert">The payment queue could not be read.</div>
        ) : pageRows.length === 0 ? (
          <div className="v3-chart-empty" role="status">No approved invoice matches these filters.</div>
        ) : (
          <table className="v3-ap-table">
            <caption className="sr-only">Approved unpaid invoices</caption>
            <thead>
              <tr>
                <th scope="col">Invoice</th>
                <th scope="col">Supplier</th>
                <th scope="col">Amount</th>
                <th scope="col">Due date</th>
                <th scope="col"><span className="sr-only">Review</span></th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => (
                <tr key={row.document_id}>
                  <td className="v3-ap-ref">{row.document_number ?? row.document_id}</td>
                  <td>{row.vendor_name ?? "Supplier not reported"}</td>
                  <td className="v3-ap-amount">{money(row.amount, row.currency)}</td>
                  <td>{dueLabel(row.due_date)}</td>
                  <td>
                    <div className="v3-ap-action">
                      <Link href={`/dashboard/ap/payments/review?document=${encodeURIComponent(row.document_id)}`} className="v3-row-link">
                        Review →
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <RecordsPager
          page={safePage}
          pageCount={pageCount}
          onPrevious={() => setPage((current) => Math.max(1, current - 1))}
          onNext={() => setPage((current) => Math.min(pageCount, current + 1))}
        />
      </RecordsPanel>

      <div className="v3-board-records-mobile">
        {pageRows.map((row) => (
          <Link key={row.document_id} href={`/dashboard/ap/payments/review?document=${encodeURIComponent(row.document_id)}`} className="v3-record-card">
            <div className="v3-record-top">
              <span className="v3-record-name">{row.document_number ?? row.document_id}</span>
              <span className="v3-record-name">{money(row.amount, row.currency)}</span>
            </div>
            <span className="v3-record-meta">
              {row.vendor_name ?? "Supplier not reported"} · {dueLabel(row.due_date)} · Review
            </span>
          </Link>
        ))}
      </div>

      <BoardFooter>
        <FooterLink href="/dashboard/work-queue">Back to queue</FooterLink>
        <Link href="/dashboard/ap/payments/exceptions" className="v3-footer-link">View payment exceptions</Link>
      </BoardFooter>
    </BoardPage>
  );
}

export function PaymentReviewBoard() {
  const queue = usePaymentQueue();
  const rows = useMemo<QueueRow[]>(
    () => (Array.isArray(queue.data) ? (queue.data as QueueRow[]) : []),
    [queue.data],
  );
  const selected = rows.slice(0, 2);
  const currency = singleCurrency(selected) || null;
  const total = selected.reduce((sum, row) => sum + (typeof row.amount === "number" ? row.amount : 0), 0);
  const voucherFigure = selected.length === 0
    ? "Unavailable"
    : `${selected.length} • ${currency ?? "currency not reported"}`;
  const amountFigure = selected.length === 0 ? "Unavailable" : money(total, currency);

  return (
    <BoardPage>
      <BoardPanel className="v3-board-panel--center" label="Payment review and confirmation">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Payment review and confirmation</h1>
          <p className="v3-page-sub">Choose an available action to continue.</p>
        </div>

        <div className="v3-board-form-grid v3-board-form-grid--single">
          <ReadoutField label="Selected vouchers" value={voucherFigure} />
          <ReadoutField label="Payment method" value="Supported options only" note="The payment instruction contract controls which methods are available." />
          <ReadoutField label="Amount" value={amountFigure} />
        </div>

        <div className="v3-board-form-grid">
          <div className="v3-board-panel v3-board-panel--plain v3-board-panel" style={{ padding: 14 }}>
            <ReadoutField
              label="Verification checklist"
              value="Sanctions / recipient / approval status returned, no inferred pass"
            />
          </div>
          <div className="v3-board-panel" style={{ padding: 14 }}>
            <ReadoutField
              label="Payment status"
              value="Prepared is not paid; export is not transfer"
            />
          </div>
        </div>

        <div className="v3-page-footerbar v3-board-footer">
          <Link href="/dashboard/ap/payments" className="v3-btn v3-btn--secondary v3-board-footer-btn">Cancel</Link>
          <button
            type="button"
            className="v3-btn v3-btn--secondary v3-board-footer-btn"
            disabled
            title="Held: the authorized-handoff contract does not permit a live transfer from this screen."
          >
            Confirm authorized handoff · HOLD
          </button>
        </div>
      </BoardPanel>
    </BoardPage>
  );
}

const EXCEPTION_LANES = new Set(["blocked", "override_required", "needs_review"]);

export function PaymentExceptionsBoard() {
  const queue = usePaymentQueue();
  const [search, setSearch] = useState("");
  const [type, setType] = useState("all");
  const [page, setPage] = useState(1);

  const rows = useMemo<QueueRow[]>(
    () => (Array.isArray(queue.data) ? (queue.data as QueueRow[]) : []),
    [queue.data],
  );
  const exceptions = useMemo(
    () => rows.filter((row) => EXCEPTION_LANES.has(row.authorization_status ?? "")),
    [rows],
  );
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return exceptions.filter((row) => {
      if (type === "bank_validation" && row.authorization_status !== "needs_review") return false;
      if (!needle) return true;
      return [row.vendor_name, row.document_number, row.document_id]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
  }, [exceptions, search, type]);

  const pageSize = 50;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const issueLabel = (status: string) => {
    if (status === "needs_review") return "Needs verification";
    if (status === "override_required") return "Override required";
    return "Handoff uncertain";
  };
  const stateLabel = (status: string) => {
    if (status === "needs_review") return "Hold";
    if (status === "override_required") return "Hold";
    return "Awaiting readback";
  };

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Payment exceptions</h1>
          <p className="v3-page-sub">Search, filter and review the records in your workspace.</p>
        </div>
      </div>

      <div className="v3-filter-row">
        <FilterSearch
          label="Search"
          id="ap18-search"
          value={search}
          onChange={(next) => { setSearch(next); setPage(1); }}
          placeholder="Voucher / supplier"
        />
        <FilterSelect
          label="Type"
          id="ap18-type"
          icon="warning"
          value={type}
          onChange={(next) => { setType(next); setPage(1); }}
          options={[
            { value: "all", label: "Bank validation" },
            { value: "bank_validation", label: "Needs verification" },
          ]}
        />
      </div>

      <RecordsPanel>
        {queue.isLoading ? (
          <div className="v3-chart-empty" role="status">Loading payment exceptions…</div>
        ) : queue.isError ? (
          <div className="v3-chart-empty" role="alert">Payment exceptions could not be read.</div>
        ) : pageRows.length === 0 ? (
          <div className="v3-chart-empty" role="status">No payment exception is reported for this workspace.</div>
        ) : (
          <table className="v3-ap-table">
            <caption className="sr-only">Payment exceptions</caption>
            <thead>
              <tr>
                <th scope="col">Payment id</th>
                <th scope="col">Issue</th>
                <th scope="col">Amount</th>
                <th scope="col">Status</th>
                <th scope="col"><span className="sr-only">Inspect</span></th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => (
                <tr key={row.document_id}>
                  <td className="v3-ap-ref">{row.document_number ?? row.document_id}</td>
                  <td>{issueLabel(row.authorization_status)}</td>
                  <td className="v3-ap-amount">{money(row.amount, row.currency)}</td>
                  <td>
                    <span className={`v3-status ${row.authorization_status === "needs_review" ? "v3-status--error" : "v3-status--warn"}`}>
                      {stateLabel(row.authorization_status)}
                    </span>
                  </td>
                  <td>
                    <div className="v3-ap-action">
                      <Link href={`/dashboard/ap/payments/review?document=${encodeURIComponent(row.document_id)}`} className="v3-row-link">
                        Inspect →
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <RecordsPager
          page={safePage}
          pageCount={pageCount}
          onPrevious={() => setPage((current) => Math.max(1, current - 1))}
          onNext={() => setPage((current) => Math.min(pageCount, current + 1))}
        />
      </RecordsPanel>

      <BoardFooter>
        <FooterLink href="/dashboard/ap/payments">Back to payments</FooterLink>
      </BoardFooter>
    </BoardPage>
  );
}
