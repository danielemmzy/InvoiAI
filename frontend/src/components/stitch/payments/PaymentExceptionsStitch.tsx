"use client";

import "@/app/stitch-features.css";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { usePaymentQueue } from "@/hooks/useAP";
import { apApi, type PaymentQueueRow } from "@/api/ap";
import { useAppStore } from "@/store/useAppStore";
import PageHeading from "@/components/stitch/PageHeading";
import { SanctionsModal } from "./payment-dialogs";
import { Icon, STATUS_LABEL, STATUS_TONE_SUCCESS as STATUS_TONE, dateLabel, initials, money } from "./payment-ui";
import { formatCurrencyTotals, isMixedCurrency, singleCurrency, totalsByCurrency } from "@/lib/paymentCurrency";

/**
 * Banking Exceptions & Blocked Beneficiaries — approved Stitch frame
 * `505a9bcd…`. A separate screen from the payment instruction queue: the frame
 * draws an export-halt banner, four triage cards, a segmented queue filter and a
 * diagnostic table.
 *
 * Every number is derived from rows the server returned. The frame's batch
 * identifiers, IBAN/route values, pre-compiled pain.001 state and Camt.053
 * settlement totals have no backend contract, so they are stated as unavailable
 * instead of being invented.
 */

type Lane = "all" | "exceptions" | "ready";

export default function PaymentExceptionsStitch() {
  const ws = useAppStore((s) => s.activeWorkspace);
  const queue = usePaymentQueue();
  const [lane, setLane] = useState<Lane>("exceptions");
  const [search, setSearch] = useState("");
  const [screening, setScreening] = useState<PaymentQueueRow | null>(null);

  const permissions = useQuery({
    queryKey: ["ap-action-access", ws?.id],
    queryFn: apApi.actionAccess,
    enabled: !!ws?.id,
    staleTime: 0,
    retry: false,
  });
  const canRemediate = !permissions.isError && !!permissions.data?.permissions.includes("payments:authorize");

  const rows = useMemo(() => queue.data ?? [], [queue.data]);
  /** Reporting currency of the returned set; null when the rows span currencies. */
  // No guessed currency: when neither the rows nor the workspace report one,
  // the figures render as "currency not reported".
  const currency = singleCurrency(rows) || ws?.currency || null;

  const blocked = useMemo(
    () => rows.filter((row) => row.authorization_status === "blocked" || row.authorization_status === "override_required"),
    [rows],
  );
  const review = useMemo(() => rows.filter((row) => row.authorization_status === "needs_review"), [rows]);
  const ready = useMemo(() => rows.filter((row) => row.authorization_status === "authorized"), [rows]);
  // Per-currency aggregation: a lane that spans currencies shows one amount per
  // currency rather than a cross-currency sum under a single code.
  const total = (list: PaymentQueueRow[]) => formatCurrencyTotals(list, money, ws?.currency);

  const visible = useMemo(() => {
    const base = lane === "exceptions" ? blocked : lane === "ready" ? ready : rows;
    const query = search.trim().toLowerCase();
    if (!query) return base;
    return base.filter((row) =>
      [row.vendor_name, row.document_number, row.erp_bill_id, row.document_id]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }, [lane, blocked, ready, rows, search]);

  const currencyIsMixed = isMixedCurrency(rows);
  const currencyCodes = useMemo(() => totalsByCurrency(rows).map((group) => group.currency), [rows]);

  return (
    <div className="sf-frame">
      <div className="flex w-full flex-col">
        <div className="px-space-lg pb-space-2xl pt-space-lg">
          <nav className="flex items-center gap-2" aria-label="Breadcrumb">
            <Link href="/dashboard/ap/payments" className="font-body-sm text-body-sm text-text-secondary hover:text-on-surface">Payments</Link>
            <Icon name="chevron_right" className="text-[14px] text-text-secondary" />
            <span className="font-title-sm text-title-sm text-on-surface">Banking Exceptions &amp; Blocked Beneficiaries</span>
          </nav>

          <div className="mt-space-md">
            <PageHeading
              eyebrow="FINANCE WORKSPACE"
              title="Payment exceptions"
              note="Beneficiary banking discrepancies that halt payment export."
            />
          </div>

          <div data-anchor="exceptions-alert" className="mt-space-md rounded-xl bg-surface-container px-space-md py-space-sm">
            <div className="flex flex-wrap items-start justify-between gap-space-md">
              <div className="flex items-start gap-3">
                <Icon name="gpp_maybe" className="mt-0.5 text-[24px] text-error-text" />
                <div>
                  <h2 className="font-title-md text-title-md text-error-text">
                    {blocked.length
                      ? `${blocked.length} voucher${blocked.length === 1 ? "" : "s"} excluded from payment export due to beneficiary banking discrepancies`
                      : "No vouchers are currently excluded from payment export"}
                  </h2>
                  <p className="mt-1 max-w-3xl font-body-sm text-body-sm text-text-secondary">
                    {blocked.length
                      ? "The payment authorization check returned blocked or override-required results. Nothing is exported, batched or marked paid while an exception is open."
                      : "The payment authorization check returned no blocked vouchers. This view stays empty until the server reports one."}
                  </p>
                  <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-surface-white px-2 py-0.5 font-label-sm text-label-sm text-error-text shadow-sm">
                    {blocked.length ? "EXPORT HALTED" : "CLEAR"}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-space-sm">
                <button
                  type="button"
                  disabled
                  title="IBAN re-validation needs the bank instruction export contract; the queue returns no account data."
                  className="h-10 px-4 rounded-lg bg-surface-white font-title-sm text-title-sm text-text-secondary opacity-60 cursor-not-allowed"
                >
                  Re-validate All IBANs (ISO 7064)
                </button>
                <button
                  type="button"
                  onClick={() => { setLane("exceptions"); setSearch(""); }}
                  className="sf-focus h-10 px-4 rounded-lg bg-surface-white font-title-sm text-title-sm text-on-surface flex items-center gap-1.5"
                >
                  <Icon name="rule" className="text-[18px] text-text-secondary" /> Inspect Banking Errors
                </button>
              </div>
            </div>
          </div>

          <div data-anchor="exceptions-kpi" className="mt-space-md grid grid-cols-1 gap-space-md sm:grid-cols-2 lg:grid-cols-4">
            <TriageCard tone="error" label="Blocked / Exceptions" icon="error_outline" value={total(blocked)} pill={`${blocked.length} Vouchers`} foot="Requires manual AP compliance sign-off" />
            <TriageCard tone="success" label="Ready for Batch" icon="check_circle" value={total(ready)} pill={`${ready.length} Vouchers`} foot="Cleared payment authorization checks" />
            <TriageCard tone="muted" label="Needs Review" icon="lock_clock" value={`${review.length} Vouchers`} pill={total(review)} foot="Awaiting a manual review decision" />
            <TriageCard tone="muted" label="Queue Returned" icon="account_balance" value={`${rows.length} Records`} pill={currencyIsMixed ? `${currencyCodes.length} currencies` : currency ?? "Currency not reported"} foot={currencyIsMixed ? "Rows span more than one currency; no combined total is shown" : "Single reporting currency returned"} />
          </div>

          <div data-anchor="exceptions-lanes" className="mt-space-md flex flex-wrap items-center justify-between gap-space-sm">
            <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Banking exception filters">
              <LaneButton active={lane === "all"} onClick={() => setLane("all")} icon="view_list" label={`All Instructions (${rows.length})`} />
              <LaneButton active={lane === "exceptions"} onClick={() => setLane("exceptions")} icon="warning" label={`Exceptions Only (${blocked.length})`} />
              <LaneButton active={lane === "ready"} onClick={() => setLane("ready")} icon="verified" label={`Ready to Transmit (${ready.length})`} />
            </div>
            <div className="flex flex-wrap items-center gap-space-sm">
              <label className="relative flex items-center">
                <span className="sr-only">Search banking exceptions</span>
                <Icon name="search" className="pointer-events-none absolute left-2.5 text-[16px] text-text-secondary" />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search supplier, voucher, ERP bill"
                  className="h-9 w-64 rounded-lg bg-surface-white pl-9 pr-3 font-body-sm text-body-sm text-on-surface shadow-sm"
                />
              </label>
              <button
                type="button"
                disabled
                title="Diagnostic rules are evaluated by the payment authorization service, not in the browser."
                className="h-9 px-3 rounded-lg bg-surface-container-low font-title-sm text-title-sm text-text-secondary opacity-60 cursor-not-allowed flex items-center gap-1.5"
              >
                <Icon name="tune" className="text-[18px]" /> Rules Engine
              </button>
            </div>
          </div>

          <div data-anchor="exceptions-table" className="mt-space-md overflow-hidden rounded-xl bg-surface-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle p-space-md">
              <div className="flex items-center gap-2">
                <Icon name="account_balance_wallet" className="text-[20px] text-primary" />
                <h2 className="font-title-sm text-title-sm uppercase tracking-wider text-on-surface">
                  Payment instructions queue · exceptions and blocked beneficiaries
                </h2>
              </div>
              <span className="font-label-sm text-label-sm text-text-secondary">
                Rail, account and batch assignment are held server-side and are not returned by this contract
              </span>
            </div>

            {queue.isLoading ? (
              <div className="p-space-lg font-body-md text-body-md text-text-secondary">Loading banking exceptions…</div>
            ) : queue.isError ? (
              <div role="alert" className="m-space-md rounded-lg bg-error-bg p-space-md text-error-text font-body-md text-body-md">
                Banking exception data isn’t available. The read-only queue requires workspace payment authorization access.
                <button type="button" onClick={() => queue.refetch()} className="ml-2 h-8 rounded-lg bg-surface-white px-3 font-title-sm text-title-sm text-on-surface">Retry</button>
              </div>
            ) : visible.length === 0 ? (
              <div className="p-space-lg text-center">
                <Icon name="check_circle" className="text-[32px] text-success-text" />
                <h3 className="mt-2 font-title-md text-title-md text-on-surface">
                  {lane === "exceptions" ? "No blocked beneficiaries" : "No vouchers in this view"}
                </h3>
                <p className="mt-1 font-body-md text-body-md text-text-secondary">
                  {rows.length
                    ? "The payment authorization queue returned no records for this filter."
                    : "Approved bills that have payment authorization records will appear here."}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto sf-scroll-hide">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="h-11 bg-surface-container-low font-label-sm text-label-sm uppercase tracking-wider text-text-secondary">
                      <th className="px-3">Beneficiary Supplier</th>
                      <th className="px-3">Voucher / ERP Ref</th>
                      <th className="px-3">Beneficiary Account / Route</th>
                      <th className="px-3">Diagnostic &amp; Exception Reason</th>
                      <th className="px-3 text-right">Amount</th>
                      <th className="px-3">Batch Status</th>
                      <th className="px-3 text-right">Compliance Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container">
                    {visible.map((row) => (
                      <tr key={row.document_id} className="bg-surface-white hover:bg-surface-container-low">
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2">
                            <span className={`flex h-8 w-8 items-center justify-center rounded-lg bg-surface-container font-label-md text-label-md font-bold ${row.authorization_status === "authorized" ? "text-primary" : "text-error-text"}`}>
                              {initials(row.vendor_name)}
                            </span>
                            <span className="min-w-0">
                              <span className="block truncate font-title-sm text-title-sm text-on-surface">{row.vendor_name || "Unknown supplier"}</span>
                              <span className="block font-body-sm text-body-sm text-text-secondary">Due {dateLabel(row.due_date)}</span>
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <span className="block font-title-sm text-title-sm text-on-surface">{row.document_number || row.document_id.slice(0, 8)}</span>
                          <span className="block font-mono font-body-sm text-body-sm text-text-secondary">{row.erp_bill_id || "—"}</span>
                        </td>
                        <td className="px-3 py-3">
                          <span className="block font-mono font-title-sm text-title-sm text-text-secondary">Held by server</span>
                          <span className="block font-body-sm text-body-sm text-text-secondary flex items-center gap-1">
                            <Icon name="lock" className="text-[14px] text-warning-text" /> Not exposed to the browser
                          </span>
                        </td>
                        <td className="px-3 py-3">
                          {row.blocked_reasons?.length ? (
                            <ul className="space-y-1">
                              {row.blocked_reasons.map((reason) => (
                                <li key={reason}>
                                  <span className="inline-flex items-center gap-1 rounded-full bg-error-bg px-2 py-0.5 font-label-sm text-label-sm text-error-text">
                                    <Icon name="gpp_bad" className="text-[13px]" /> {reason}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <span className="font-body-sm text-body-sm text-text-secondary">No reason text returned by the server</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <span className="block font-financial-amount-md text-financial-amount-md font-semibold text-on-surface">{money(row.amount, row.currency)}</span>
                          <span className="block font-body-sm text-body-sm text-text-secondary">{row.currency || "—"}</span>
                        </td>
                        <td className="px-3 py-3">
                          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-label-sm text-label-sm ${STATUS_TONE[row.authorization_status]}`}>
                            {STATUS_LABEL[row.authorization_status]}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right">
                          {row.blocked_reasons?.some((reason) => /sanction|aml|watchlist|screen/i.test(reason)) && (
                            <button
                              type="button"
                              data-anchor="sanctions-open"
                              onClick={() => setScreening(row)}
                              className="sf-focus mr-1 inline-flex h-8 items-center gap-1 rounded-lg bg-error-bg px-2.5 font-body-sm text-body-sm text-error-text"
                            >
                              <Icon name="gpp_maybe" className="text-[16px]" /> Screening
                            </button>
                          )}
                          <Link
                            href={`/dashboard/document/${encodeURIComponent(row.document_id)}/ap-processing?returnTo=/dashboard/ap/payments/exceptions&returnLabel=Banking%20exceptions`}
                            className="sf-focus inline-flex h-8 items-center gap-1 rounded-lg bg-surface-container-low px-2.5 font-body-sm text-body-sm text-on-surface"
                          >
                            <Icon name="edit_note" className="text-[16px]" /> Remediate
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle p-space-md">
              <span className="font-body-sm text-body-sm text-text-secondary">
                Showing <strong className="font-title-sm text-title-sm text-on-surface">{visible.length}</strong> of {rows.length} returned vouchers
                {currencyIsMixed ? " · amounts are never combined across currencies" : ""}
              </span>
              <span className="font-body-sm text-body-sm text-text-secondary">
                {canRemediate ? "Remediation opens the authorised voucher processing path" : "Record-level remediation requires payments:authorize"}
              </span>
            </div>
          </div>
        </div>
      </div>
      {screening && (
        <SanctionsModal row={screening} onClose={() => setScreening(null)} onRemediate={() => setScreening(null)} />
      )}
    </div>
  );
}

function TriageCard({ label, icon, value, pill, foot, tone }: { label: string; icon: string; value: string; pill: string; foot: string; tone: "error" | "success" | "muted" }) {
  const toneClass = tone === "error" ? "text-error-text" : tone === "success" ? "text-success-text" : "text-text-secondary";
  const pillClass = tone === "error" ? "text-error-text" : tone === "success" ? "text-success-text" : "text-text-secondary";
  return (
    <div className="flex flex-col justify-between rounded-xl bg-surface-white p-space-md shadow-sm">
      <div className="mb-2 flex items-center justify-between">
        <span className={`font-label-sm text-label-sm uppercase tracking-wider ${toneClass}`}>{label}</span>
        <Icon name={icon} className={`text-[20px] ${toneClass}`} />
      </div>
      <div className="flex flex-wrap items-baseline gap-2">
        <span className={`font-financial-amount-lg text-financial-amount-lg ${tone === "error" ? "text-error-text" : "text-on-surface"}`}>{value}</span>
        <span className={`font-label-sm text-label-sm ${pillClass}`}>{pill}</span>
      </div>
      <span className="mt-1 font-body-sm text-body-sm text-text-secondary">{foot}</span>
    </div>
  );
}

function LaneButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: string; label: string }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`sf-focus inline-flex h-9 items-center gap-1.5 rounded-lg px-3 font-title-sm text-title-sm transition-colors ${active ? "bg-surface-white text-on-surface shadow-sm" : "text-text-secondary hover:text-on-surface"}`}
    >
      <Icon name={icon} className="text-[18px]" /> {label}
    </button>
  );
}
