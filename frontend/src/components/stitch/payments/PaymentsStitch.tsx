"use client";

import "@/app/stitch-features.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  useReconcilePaymentInstruction,
  usePaymentQueue,
  usePaymentInstructions,
  usePaymentInstructionEvents,
  useScheduleDocumentPayment,
  useCancelPaymentInstruction,
} from "@/hooks/useAP";
import { apApi, type PaymentQueueRow, type PaymentAuthorizationStatus } from "@/api/ap";
import { useAppStore } from "@/store/useAppStore";
import { getErrorMessage } from "@/api/client";
import PageHeading from "@/components/stitch/PageHeading";
import { ConfirmDialog, ModalShell, SanctionsModal } from "./payment-dialogs";
import { Icon, STATUS_LABEL, STATUS_TONE, dateLabel, money, todayIso } from "./payment-ui";
import { nextSortDirection, sortPaymentRows, type PaymentSortDirection, type PaymentSortKey } from "@/lib/paymentQueue";
import { currencyScopeNote, formatCurrencyTotals, singleCurrency, totalsByCurrency } from "@/lib/paymentCurrency";
import { createPaymentSubmitController, UNRESOLVED_ATTEMPT_MESSAGE, type PaymentSubmitController } from "@/lib/paymentSubmit";
import { browserAttemptStorageAdapter, sameAttemptView, type PaymentAttempt } from "@/lib/paymentAttemptStore";

type Tab = "queue" | "batches" | "history";
type Modal = null | "sepa" | "compiling" | "sanctions" | "remittance" | "remediate" | "handoff";

/** Manual-status vocabulary: every label states that the customer reported it. */
const EXECUTION_LABEL: Record<string, string> = {
  uploaded: "Customer reported: uploaded to bank",
  in_transit: "Customer reported: in transit (bank accepted)",
  scheduled: "Customer reported: scheduled for a future date",
  rejected: "Settlement exception / cancelled by customer",
  paid: "Provider-confirmed paid (not available)",
};

export default function PaymentsStitch() {
  const ws = useAppStore((s) => s.activeWorkspace);
  const workspaceEpochValue = useAppStore((s) => s.workspaceEpoch);
  const principalId = useAppStore((s) => s.user?.user_id ?? null);
  const queue = usePaymentQueue();
  const qc = useQueryClient();

  // Payments endpoints require payments:authorize. Read permissions directly so
  // every manual-status control fails closed when the grant is absent.
  const permsQuery = useQuery({
    queryKey: ["ap-action-access", ws?.id],
    queryFn: apApi.actionAccess,
    enabled: !!ws?.id,
    staleTime: 0,
    retry: false,
  });
  const canAuthorize = !permsQuery.isError && !!permsQuery.data?.permissions.includes("payments:authorize");

  const [tab, setTab] = useState<Tab>("queue");
  const [modal, setModal] = useState<Modal>(null);
  const [search, setSearch] = useState("");
  const [currencyFilter, setCurrencyFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Confirmation step for a financial mutation; stacks over the handoff view.
  const [confirmStatus, setConfirmStatus] = useState(false);
  // Bumped after every submission so the durable attempt list is re-read.
  const [submitNonce, setSubmitNonce] = useState(0);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);
  const [sortKey, setSortKey] = useState<PaymentSortKey | null>(null);
  const [sortDirection, setSortDirection] = useState<PaymentSortDirection>("asc");
  const PAGE_SIZE = 5;

  // manual status form
  const [executionState, setExecutionState] = useState("uploaded");
  const [bankRef, setBankRef] = useState("");
  const [valueDate, setValueDate] = useState(todayIso());
  const [account, setAccount] = useState("");
  const [reason, setReason] = useState("");

  // remittance import
  const [fileName, setFileName] = useState<string | null>(null);
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvRows, setCsvRows] = useState<Record<string, string>[]>([]);
  const [csvError, setCsvError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const rows = useMemo(() => queue.data ?? [], [queue.data]);
  const rowsFor = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (currencyFilter && r.currency !== currencyFilter) return false;
      if (!q) return true;
      return [r.vendor_name, r.document_number, r.erp_bill_id, r.document_id].filter(Boolean).join(" ").toLowerCase().includes(q);
    });
    return sortPaymentRows(filtered, sortKey, sortDirection);
  }, [rows, search, currencyFilter, sortKey, sortDirection]);

  function applySort(key: PaymentSortKey) {
    setSortDirection((current) => nextSortDirection(sortKey, current, key));
    setSortKey(key);
    setPage(1);
  }

  // Server-side paging is not available on this contract (GET /ap/payments/queue
  // returns the whole queue), so paging is applied to the returned rows and the
  // footer states that explicitly instead of implying a server page window.
  const pageCount = Math.max(1, Math.ceil(rowsFor.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pagedRows = rowsFor.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const firstShown = rowsFor.length ? (currentPage - 1) * PAGE_SIZE + 1 : 0;
  const lastShown = Math.min(currentPage * PAGE_SIZE, rowsFor.length);

  const selected = rowsFor.find((r) => r.document_id === selectedId) ?? rowsFor[0] ?? rows[0] ?? null;
  const willCancel = executionState === "rejected";
  const selectedDocId = selected?.document_id ?? null;
  const instructions = usePaymentInstructions(selectedDocId);
  const latestInstruction = instructions.data?.[0] ?? null;
  const events = usePaymentInstructionEvents(latestInstruction?.id ?? null);
  const schedule = useScheduleDocumentPayment();
  const cancelInstruction = useCancelPaymentInstruction(selectedDocId ?? "");
  const reconcile = useReconcilePaymentInstruction(selectedDocId ?? "");

  const currencies = useMemo(() => Array.from(new Set(rows.map((r) => r.currency).filter(Boolean))) as string[], [rows]);
  // Amounts are never added across currencies: each KPI keeps its rows and the
  // figure is rendered per currency (see `@/lib/paymentCurrency`).
  const kpis = useMemo(() => {
    const by = (s: PaymentAuthorizationStatus) => rows.filter((r) => r.authorization_status === s);
    const authorized = by("authorized");
    const review = by("needs_review");
    const blocked = [...by("blocked"), ...by("override_required")];
    return {
      authorized: { count: authorized.length, rows: authorized },
      review: { count: review.length, rows: review },
      blocked: { count: blocked.length, rows: blocked },
      total: { count: rows.length, rows },
    };
  }, [rows]);
  const kpiScope = currencyScopeNote(rows);
  const totalOf = (list: PaymentQueueRow[]) => formatCurrencyTotals(list, money, ws?.currency);
  const blockedRows = useMemo(
    () => rows.filter((r) => r.authorization_status === "blocked" || r.authorization_status === "override_required"),
    [rows],
  );
  const selectedBlocked = blockedRows.find((r) => r.document_id === selected?.document_id) ?? blockedRows[0] ?? null;

  function toggleChecked(id: string) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const checkedRows = rows.filter((r) => checked.has(r.document_id));
  const batchRows = checkedRows.length ? checkedRows : rows.filter((r) => r.authorization_status === "authorized").slice(0, 4);
  /** Single currency of the batch composition, or null when the selection is mixed. */
  const batchCurrency = singleCurrency(batchRows);
  // No guessed currency: an unreported currency renders as "currency not reported".
  const queueCurrency = batchCurrency || currencies[0] || ws?.currency || null;

  // The submission boundary: one in-flight mutation per document, an attempt is
  // persisted before dispatch, an ambiguous outcome blocks a replay until the
  // instructions read back the exact key, and an answer that lands after a
  // workspace switch is discarded. `record` is the only place a request leaves
  // this screen.
  const submitDepsRef = useRef<{ schedule: typeof schedule; cancelInstruction: typeof cancelInstruction; latestInstruction: typeof latestInstruction } | null>(null);
  const submitControllerRef = useRef<PaymentSubmitController | null>(null);
  useEffect(() => {
    submitDepsRef.current = { schedule, cancelInstruction, latestInstruction };
  }, [schedule, cancelInstruction, latestInstruction]);
  useEffect(() => {
    submitControllerRef.current = createPaymentSubmitController({
      record: async (input) => {
        const deps = submitDepsRef.current;
        if (!deps) throw new Error("The submission boundary is not ready yet.");
        if (input.operation === "cancel") {
          // A cancellation targets the exact immutable instruction the attempt
          // recorded, never whatever happens to be first in the list now.
          if (!input.instructionId) throw new Error("No payment instruction identity was recorded.");
          await deps.cancelInstruction.mutateAsync({
            instructionId: input.instructionId,
            reason: (input.cancelReason ?? "").trim(),
          });
          return;
        }
        await deps.schedule.mutateAsync({
          documentId: input.documentId,
          payment_method: input.executionState === "scheduled" ? "scheduled_manual" : "customer_reported_handoff",
          scheduled_date: input.valueDate || null,
          idempotency_key: input.idempotencyKey,
        });
      },
      adapter: browserAttemptStorageAdapter(),
      currentEpoch: () => useAppStore.getState().workspaceEpoch,
    });
  }, []);

  // The durable attempts for this workspace, mirrored into render state only
  // when the *meaningful* attempt state changes. The controller returns a fresh
  // array every call, so a plain setState here would re-render forever once an
  // instruction list arrives.
  const [unresolvedAttempts, setUnresolvedAttempts] = useState<PaymentAttempt[]>([]);
  const refreshUnresolved = useCallback(() => {
    const controller = submitControllerRef.current;
    if (!controller) return;
    const next = controller.unresolved(principalId, ws?.id ?? null);
    setUnresolvedAttempts((prev) => (sameAttemptView(prev, next) ? prev : next));
  }, [principalId, ws?.id]);
  useEffect(() => {
    refreshUnresolved();
  }, [refreshUnresolved, selectedDocId, submitNonce, workspaceEpochValue]);
  const unresolvedForSelected = unresolvedAttempts.filter((a) => a.documentId === selectedDocId);

  // A cached instruction list must be judged by the identity it was fetched
  // under, not by whatever the render happens to show now. The epoch (and the
  // workspace) are pinned to the moment this answer arrived.
  const receiptOriginRef = useRef<{ dataUpdatedAt: number; workspaceId: string | null; workspaceEpoch: number }>({
    dataUpdatedAt: 0,
    workspaceId: null,
    workspaceEpoch: 0,
  });
  useEffect(() => {
    const at = instructions.dataUpdatedAt ?? 0;
    if (at !== receiptOriginRef.current.dataUpdatedAt) {
      receiptOriginRef.current = {
        dataUpdatedAt: at,
        workspaceId: ws?.id ?? null,
        workspaceEpoch: workspaceEpochValue,
      };
    }
  }, [instructions.dataUpdatedAt, ws?.id, workspaceEpochValue]);

  async function submitManualStatus() {
    if (!selected) return;
    const controller = submitControllerRef.current;
    if (!controller) return;
    const result = await controller.submit({
      canAuthorize,
      documentId: selected.document_id,
      executionState,
      valueDate,
      hasInstruction: !!latestInstruction,
      cancelReason: reason,
      instructionId: latestInstruction?.id ?? null,
      principalId,
      workspaceId: ws?.id ?? null,
      workspaceEpoch: workspaceEpochValue,
    });
    setSubmitNonce((n) => n + 1);

    if (result.status === "refused") {
      toast.error(result.reason);
      return;
    }
    if (result.status === "rejected") {
      // A documented refusal by the service: nothing was created.
      setConfirmStatus(false);
      toast.error(result.reason);
      return;
    }
    if (result.status === "ambiguous") {
      // Never retried automatically and never reported as done: the attempt stays
      // durable and the screen says the outcome is unknown until readback.
      setConfirmStatus(false);
      toast.error(result.reason);
      await instructions.refetch();
      return;
    }
    if (result.status === "stale") {
      // The workspace changed while the request was in flight.
      setConfirmStatus(false);
      return;
    }
    await qc.invalidateQueries({ queryKey: ["ap-action-access", ws?.id] });
    setConfirmStatus(false);
    setModal("handoff");
  }

  // An unresolved attempt is settled only by an authoritative read receipt that
  // names this principal, this workspace, this document and (for a schedule)
  // the exact idempotency key. The effect is keyed on the read itself - the
  // document, the read version and the workspace - never on the attempt array,
  // so a fresh array from the controller cannot retrigger it.
  useEffect(() => {
    const controller = submitControllerRef.current;
    if (!controller || !selectedDocId) return;
    if (!instructions.isSuccess || !Array.isArray(instructions.data)) return;
    const rows = instructions.data.map((row) => ({
      id: String(row.id),
      idempotencyKey: typeof row.idempotency_key === "string" ? row.idempotency_key : "",
      status: String(row.status ?? ""),
    }));
    const origin = receiptOriginRef.current;
    controller.reconcile({
      principalId,
      // The read is only evidence for the workspace and epoch it was fetched in.
      workspaceId: origin.workspaceId,
      workspaceEpoch: origin.workspaceEpoch,
      documentId: selectedDocId,
      readAt: origin.dataUpdatedAt,
      readable: origin.workspaceId === (ws?.id ?? null),
      complete: true,
      instructions: rows,
    });
    refreshUnresolved();
  }, [
    instructions.isSuccess,
    instructions.data,
    instructions.dataUpdatedAt,
    selectedDocId,
    principalId,
    ws?.id,
    workspaceEpochValue,
    refreshUnresolved,
  ]);

  function onRemittanceFile(file: File | null) {
    setCsvError(null);
    setCsvRows([]);
    setCsvHeaders([]);
    if (!file) return;
    setFileName(file.name);
    if (file.size > 25 * 1024 * 1024) {
      setCsvError("File exceeds the 25 MB statement limit.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? "");
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (!lines.length) {
        setCsvError("The file has no readable rows.");
        return;
      }
      const headers = lines[0].split(",").map((h) => h.trim());
      const records = lines.slice(1, 21).map((line) => {
        const cells = line.split(",");
        return headers.reduce<Record<string, string>>((acc, h, i) => ({ ...acc, [h]: (cells[i] ?? "").trim() }), {});
      });
      setCsvHeaders(headers);
      setCsvRows(records);
    };
    reader.readAsText(file);
  }

  return (
    <div className="sf-frame">
      {modal === "handoff" && selected ? (
        <HandoffView
          row={selected}
          instruction={latestInstruction}
          events={events.data ?? []}
          eventsLoading={events.isLoading}
          canAuthorize={canAuthorize}
          executionState={executionState}
          setExecutionState={setExecutionState}
          bankRef={bankRef}
          setBankRef={setBankRef}
          valueDate={valueDate}
          setValueDate={setValueDate}
          account={account}
          setAccount={setAccount}
          reason={reason}
          setReason={setReason}
          pending={schedule.isPending || cancelInstruction.isPending}
          onSubmit={() => setConfirmStatus(true)}
          onBack={() => setModal(null)}
          unresolved={unresolvedForSelected.length > 0}
          onCheckStatus={() => { void instructions.refetch(); }}
          canReconcile={!!latestInstruction && ["processing", "paid"].includes(latestInstruction.status) && !!latestInstruction.provider_payment_id}
          reconcilePending={reconcile.isPending}
          onReconcile={async () => {
            if (!latestInstruction) return;
            try {
              await reconcile.mutateAsync(latestInstruction.id);
              toast.success("Provider status checked; the instruction was updated from the provider response.");
            } catch (err) {
              toast.error(getErrorMessage(err, "The provider status could not be confirmed. The instruction was left unchanged."));
            }
          }}
        />
      ) : (
        <div className="w-full bg-page-bg min-h-screen">
          <div className="flex flex-col w-full">
            {/* Top utility context & breadcrumbs */}
            <div className="px-space-lg pt-space-lg pb-space-md">
              {/* These two rows only split side-by-side where there is room for
                  both halves. At `lg` (1024) the rail leaves ~790px of content,
                  so the action pair squeezed the title column to ~250px and the
                  h1 wrapped onto five lines. */}
              <div className="flex flex-col gap-space-sm xl:flex-row xl:items-center xl:justify-between">
                <nav className="flex flex-wrap items-center gap-2" aria-label="Breadcrumb">
                  <span className="font-body-sm text-body-sm text-text-secondary">Operations</span>
                  <Icon name="chevron_right" className="text-[14px] text-text-secondary" />
                  <span className="font-body-sm text-body-sm text-text-secondary">Payments</span>
                  <Icon name="chevron_right" className="text-[14px] text-text-secondary" />
                  <span className="font-title-sm text-title-sm text-on-surface">Payment Instructions &amp; Status Handoff</span>
                </nav>
                <div className="flex flex-wrap items-center gap-space-sm">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-container font-label-sm text-label-sm text-primary uppercase tracking-wider">
                    <Icon name="lock" className="text-[14px]" /> Customer-reported status only
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-success-bg font-label-sm text-label-sm text-success-text">
                    <span className="w-1.5 h-1.5 rounded-full bg-success-text" />
                    InvoiAI does not execute bank transfers
                  </span>
                </div>
              </div>
              <div className="mt-space-md min-w-0 payments-page-head">
                <PageHeading
                  eyebrow="FINANCE WORKSPACE"
                  title="Payment Instructions & Manual Status Handoff"
                  note="Prepare payment instruction exports for approved vouchers and record external customer-reported disbursement status. InvoiAI does not execute bank transfers."
                  actions={
                    <div className="flex flex-wrap items-center gap-space-sm xl:justify-end">
                      <button
                        type="button"
                        data-anchor="remittance-open" onClick={() => setModal("remittance")}
                        className="sf-focus inline-flex items-center justify-center gap-2 h-11 px-space-md rounded-lg bg-surface-white text-on-surface font-title-sm text-title-sm shadow-sm hover:bg-surface-container-low transition-colors"
                      >
                        <Icon name="upload_file" className="text-[20px] text-text-secondary" />
                        Import Remittance Confirmation (CSV)
                      </button>
                      <button
                        type="button"
                        data-anchor="sepa-open" onClick={() => setModal("sepa")}
                        className="sf-focus inline-flex items-center justify-center gap-2 h-11 px-space-md rounded-lg bg-primary-container text-on-primary font-title-sm text-title-sm shadow-sm hover:bg-secondary transition-colors"
                      >
                        <Icon name="add_circle" className="text-[20px] text-on-primary" />
                        + Create Payment Instruction Batch
                      </button>
                    </div>
                  }
                />
              </div>
            </div>

            {/* KPI strip (derived from returned queue rows) */}
            <div className="px-space-lg mb-space-lg">
              <div data-anchor="kpi-card" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-space-md">
                <KpiCard label="Ready for Instruction Batch" icon="account_balance_wallet" value={totalOf(kpis.authorized.rows)} foot={`${kpis.authorized.count} authorized vouchers pending banking export${kpiScope}`} dot />
                <KpiCard label="Needs Review" icon="receipt_long" value={totalOf(kpis.review.rows)} foot={`${kpis.review.count} vouchers require payment review`} />
                <KpiCard label="Blocked / Override Required" icon="verified" value={totalOf(kpis.blocked.rows)} foot={`${kpis.blocked.count} vouchers blocked by authorization checks`} />
                <KpiCard label="Queue Records" icon="sync_alt" value={`${kpis.total.count} Records`} foot={`${totalOf(kpis.total.rows)} total returned value${kpiScope}`} />
              </div>
            </div>

            {/* Tabs and toolbar */}
            <div className="px-space-lg">
              <div data-anchor="tabs" className="flex flex-wrap items-center justify-between gap-space-sm rounded-xl bg-surface-white shadow-sm p-1.5">
                <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Payment instruction views">
                  <TabButton active={tab === "queue"} onClick={() => setTab("queue")} label="Approved Vouchers (Ready for Batch)" count={kpis.authorized.count} />
                  <TabButton anchor="tab-batches" active={tab === "batches"} onClick={() => setTab("batches")} label="Generated Payment Batches" />
                  <TabButton anchor="tab-history" active={tab === "history"} onClick={() => setTab("history")} label="Remittance History & Audit" />
                </div>
                <div className="flex flex-wrap items-center gap-space-sm pr-1.5">
                  <span className="font-body-sm text-body-sm text-text-secondary">
                    Selected: <strong className="text-on-surface">{checkedRows.length}</strong> voucher{checkedRows.length === 1 ? "" : "s"}
                    {checkedRows.length > 0 && <> ({totalOf(checkedRows)})</>}
                  </span>
                  <Link
                    href="/dashboard/ap/payments/exceptions"
                    className="sf-focus h-9 px-3 rounded-lg bg-error-bg text-error-text font-title-sm text-title-sm flex items-center gap-1.5"
                  >
                    <Icon name="gpp_maybe" className="text-[18px]" /> Banking exceptions ({blockedRows.length})
                  </Link>
                  <button
                    type="button"
                    disabled
                    title="Payment instruction file export is not enabled by an approved backend contract in this release."
                    className="h-9 px-3 rounded-lg bg-surface-container-low text-text-secondary font-title-sm text-title-sm flex items-center gap-1.5 opacity-60 cursor-not-allowed"
                  >
                    <Icon name="file_download" className="text-[18px]" /> Export Selected Batch (CSV)
                  </button>
                </div>
              </div>

              {tab === "queue" && (
                <>
                  <div data-anchor="filters" className="mt-space-md flex flex-col gap-space-sm rounded-xl bg-surface-white shadow-sm p-2.5 lg:flex-row lg:items-center">
                    <div className="flex flex-wrap items-center gap-space-sm">
                      <span className="font-body-sm text-body-sm text-text-secondary">Filter returned vouchers</span>
                    </div>
                    <div className="flex flex-1 flex-wrap items-center gap-space-sm lg:justify-end">
                      <label className="relative flex items-center">
                        <span className="sr-only">Search payment queue</span>
                        <Icon name="search" className="absolute left-2.5 text-[18px] text-text-secondary pointer-events-none" />
                        <input
                          type="search"
                          value={search}
                          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                          placeholder="Search supplier, voucher, ERP bill"
                          className="h-9 pl-9 pr-3 rounded-lg bg-surface-white border border-border-subtle font-body-sm text-body-sm text-on-surface"
                        />
                      </label>
                      <label className="flex items-center gap-2 h-9 px-3 rounded-lg bg-surface-white border border-border-subtle font-body-sm text-body-sm text-text-secondary">
                        Currency:
                        <select value={currencyFilter} onChange={(e) => { setCurrencyFilter(e.target.value); setPage(1); }} className="bg-transparent text-on-surface outline-none">
                          <option value="">All</option>
                          {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                      </label>
                      <span
                        title="Rails are assigned server-side; the queue contract does not return a payment rail."
                        className="h-9 px-3 rounded-lg bg-surface-container-low font-body-sm text-body-sm text-text-secondary flex items-center gap-1.5"
                      >
                        Method: All Rails <Icon name="arrow_drop_down" className="text-[18px]" />
                      </span>
                      <span className="h-9 px-3 rounded-lg bg-surface-container-low font-body-sm text-body-sm text-text-secondary flex items-center gap-1.5">
                        Legal Entity: {ws?.name ?? "Workspace"} <Icon name="arrow_drop_down" className="text-[18px]" />
                      </span>
                      <button
                        type="button"
                        onClick={() => { setSearch(""); setCurrencyFilter(""); }}
                        aria-label="Clear payment queue filters"
                        title="Clear filters"
                        className="sf-focus h-9 w-9 rounded-lg text-text-secondary flex items-center justify-center hover:bg-surface-container-low"
                      >
                        <Icon name="filter_alt_off" className="text-[20px]" />
                      </button>
                    </div>
                  </div>

                  {queue.isLoading ? (
                    <div className="mt-space-lg bg-surface-white rounded-xl shadow-sm p-space-lg font-body-md text-body-md text-text-secondary">Loading payment authorization queue…</div>
                  ) : queue.isError ? (
                    <div role="alert" className="mt-space-lg bg-error-bg text-error-text rounded-xl p-space-md flex items-center justify-between gap-space-md">
                      <span className="font-body-md text-body-md">Payment authorization data isn&rsquo;t available. The read-only queue requires workspace payment authorization access.</span>
                      <button type="button" onClick={() => queue.refetch()} className="h-9 px-3 rounded-lg bg-surface-white text-on-surface font-title-sm text-title-sm">Retry</button>
                    </div>
                  ) : rowsFor.length === 0 ? (
                    <div className="mt-space-lg bg-surface-white rounded-xl shadow-sm p-space-lg text-center">
                      <h2 className="font-headline-sm text-headline-sm text-on-surface">No bills in the authorization queue</h2>
                      <p className="mt-1 font-body-md text-body-md text-text-secondary">
                        {rows.length ? "No records match the current search or currency filter." : "Approved bills that have payment authorization records will appear here."}
                      </p>
                    </div>
                  ) : (
                    <div className="mt-space-md grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start pb-space-2xl">
                      {/* Left column: queue table */}
                      <div className="lg:col-span-7 flex flex-col gap-space-md">
                        <div data-anchor="queue-card" className="bg-surface-white rounded-xl shadow-sm overflow-hidden flex flex-col">
                          <div className="p-space-md flex items-center justify-between bg-surface-white">
                            <div className="flex items-center gap-space-sm">
                              <span className="font-title-md text-title-md text-on-surface">Approved Payment Queue</span>
                              <span className="px-2 py-0.5 rounded-full bg-surface-container-low font-label-sm text-label-sm text-text-secondary">{rowsFor.length} Ready</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <button type="button" disabled title="Payment export is gated in this release." className="h-8 px-2.5 rounded-lg bg-surface-container-low text-text-secondary text-body-sm font-body-sm flex items-center gap-1 opacity-60 cursor-not-allowed">
                                <Icon name="download" className="text-[16px]" /> Batch CSV
                              </button>
                              <button type="button" disabled title="ERP sync of payment instructions is gated in this release." className="h-8 px-2.5 rounded-lg bg-surface-container-low text-text-secondary text-body-sm font-body-sm flex items-center gap-1 opacity-60 cursor-not-allowed">
                                <Icon name="sync" className="text-[16px]" /> Sync ERP
                              </button>
                            </div>
                          </div>
                          <div className="overflow-x-auto sf-scroll-hide">
                            <table className="w-full text-left border-collapse">
                              <thead>
                                <tr className="bg-surface-container-low h-10 text-text-secondary font-label-sm text-label-sm uppercase tracking-wider">
                                  <th className="w-12 px-3 py-2 text-center">
                                    <input type="checkbox" aria-label="Select all vouchers on this page" checked={pagedRows.length > 0 && pagedRows.every((r) => checked.has(r.document_id))} onChange={() => setChecked(pagedRows.every((r) => checked.has(r.document_id)) ? new Set() : new Set(pagedRows.map((r) => r.document_id)))} className="w-4 h-4 rounded text-primary-container focus:ring-0 cursor-pointer" />
                                  </th>
                                  <SortHeader label="Voucher & Supplier" sortKey="supplier" activeKey={sortKey} direction={sortDirection} onSort={applySort} />
                                  <th className="px-3 py-2">ERP Bill Reference</th>
                                  <th className="px-3 py-2 text-right" aria-sort={sortKey === "amount" ? (sortDirection === "asc" ? "ascending" : "descending") : "none"}>
                                    <button type="button" onClick={() => applySort("amount")} className="sf-focus inline-flex items-center gap-1 font-label-sm text-label-sm uppercase tracking-wider hover:text-on-surface">
                                      Amount<SortGlyph active={sortKey === "amount"} direction={sortDirection} />
                                    </button>
                                  </th>
                                  <th className="px-3 py-2 text-center">Status</th>
                                  <th className="w-16 px-3 py-2 text-center">Action</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-surface-container">
                                {pagedRows.map((row) => {
                                  const isSel = row.document_id === selected?.document_id;
                                  return (
                                    <tr key={row.document_id} onClick={() => setSelectedId(row.document_id)} className={`${isSel ? "bg-surface-container" : "bg-surface-white hover:bg-surface-container-low"} transition-colors cursor-pointer group`}>
                                      <td className="w-12 px-3 py-3 text-center">
                                        <input type="checkbox" aria-label={`Select ${row.document_number ?? row.document_id}`} checked={checked.has(row.document_id)} onChange={() => toggleChecked(row.document_id)} onClick={(e) => e.stopPropagation()} className="w-4 h-4 rounded text-primary-container focus:ring-0 cursor-pointer" />
                                      </td>
                                      <td className="px-3 py-3">
                                        <div className="flex flex-col">
                                          <span className={`font-title-sm text-title-sm ${isSel ? "text-primary" : "text-on-surface"}`}>{row.document_number || row.document_id.slice(0, 8)}</span>
                                          <span className="font-body-md text-body-md text-on-surface font-semibold">{row.vendor_name || "Unknown supplier"}</span>
                                          <span className="font-body-sm text-body-sm text-text-secondary">Due: {dateLabel(row.due_date)}</span>
                                        </div>
                                      </td>
                                      <td className="px-3 py-3">
                                        <div className="flex flex-col">
                                          <span className="font-body-sm text-body-sm font-mono text-on-surface font-medium">{row.erp_bill_id || "—"}</span>
                                          <span className="font-body-sm text-body-sm text-text-secondary flex items-center gap-1 mt-0.5">
                                            <Icon name="euro" className="text-[14px] text-primary" /> Bank details held by server
                                          </span>
                                        </div>
                                      </td>
                                      <td className="px-3 py-3 text-right">
                                        <div className="flex flex-col items-end">
                                          <span className="font-financial-amount-md text-financial-amount-md text-on-surface font-semibold">{money(row.amount, row.currency)}</span>
                                          <span className="font-body-sm text-body-sm text-text-secondary">{row.currency || "—"}</span>
                                        </div>
                                      </td>
                                      <td className="px-3 py-3 text-center">
                                        <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-label-sm text-label-sm ${STATUS_TONE[row.authorization_status]}`}>{STATUS_LABEL[row.authorization_status]}</span>
                                      </td>
                                      <td className="w-16 px-3 py-3 text-center">
                                        <Link
                                          href={`/dashboard/document/${encodeURIComponent(row.document_id)}/ap-processing?returnTo=/dashboard/ap/payments&returnLabel=Payment%20Instructions`}
                                          aria-label={`Inspect ${row.document_number ?? "voucher"}`}
                                          className="inline-flex w-8 h-8 rounded-lg items-center justify-center text-text-secondary hover:bg-surface-container hover:text-on-surface transition-colors"
                                          onClick={(e) => e.stopPropagation()}
                                        >
                                          <Icon name="visibility" className="text-[18px]" />
                                        </Link>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                          <div className="p-space-md bg-surface-white flex flex-col sm:flex-row items-center justify-between gap-space-sm">
                            <span className="font-body-sm text-body-sm text-text-secondary">
                              Showing <strong className="font-title-sm text-title-sm text-on-surface">{firstShown}–{lastShown}</strong> of {rowsFor.length} approved vouchers ready for payment instruction
                              <span className="text-text-secondary"> · page size {PAGE_SIZE} · client paging (queue contract returns the full set)</span>
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setPage(Math.max(1, currentPage - 1))}
                                disabled={currentPage === 1}
                                className="sf-focus w-8 h-8 rounded flex items-center justify-center text-text-secondary hover:bg-surface-container disabled:text-outline-variant disabled:cursor-not-allowed"
                                aria-label="Previous page"
                              ><Icon name="chevron_left" /></button>
                              {Array.from({ length: pageCount }, (_, index) => index + 1).map((number) => (
                                <button
                                  key={number}
                                  type="button"
                                  onClick={() => setPage(number)}
                                  aria-current={number === currentPage ? "page" : undefined}
                                  className={`sf-focus w-8 h-8 rounded flex items-center justify-center font-title-sm text-title-sm ${number === currentPage ? "bg-primary-container text-on-primary" : "text-text-secondary hover:bg-surface-container"}`}
                                >{number}</button>
                              ))}
                              <button
                                type="button"
                                onClick={() => setPage(Math.min(pageCount, currentPage + 1))}
                                disabled={currentPage === pageCount}
                                className="sf-focus w-8 h-8 rounded flex items-center justify-center text-text-secondary hover:bg-surface-container disabled:text-outline-variant disabled:cursor-not-allowed"
                                aria-label="Next page"
                              ><Icon name="chevron_right" /></button>
                            </div>
                          </div>
                        </div>
                        <div className="bg-surface-white rounded-xl shadow-sm p-space-md flex items-center gap-3">
                          <Icon name="security_update_good" className="text-[22px] text-primary" />
                          <div>
                            <div className="font-title-sm text-title-sm text-on-surface">Automated Integrity Hash Verification</div>
                            <div className="font-body-sm text-body-sm text-text-secondary">Payment instruction export files require server-side signing; no client-side hash is invented.</div>
                          </div>
                        </div>
                      </div>

                      {/* Right column: active selection detail */}
                      <div className="lg:col-span-5">
                        <div data-anchor="detail-card" className="bg-surface-white rounded-xl shadow-sm overflow-hidden">
                          <div className="p-space-md border-b border-border-subtle flex items-start justify-between gap-3">
                            <div>
                              <div className="font-label-sm text-label-sm uppercase tracking-wider text-text-secondary">Active Selection</div>
                              <div className="font-title-md text-title-md text-on-surface mt-0.5">{selected ? "Payment authorization record" : "No voucher selected"}</div>
                            </div>
                            {selected && <span className={`px-2.5 py-1 rounded-full font-label-sm text-label-sm ${STATUS_TONE[selected.authorization_status]}`}>{STATUS_LABEL[selected.authorization_status]}</span>}
                          </div>
                          {selected && (
                            <div className="p-space-md flex flex-col gap-space-md">
                              <div className="flex items-start justify-between gap-3">
                                <div>
                                  <div className="font-title-md text-title-md text-on-surface">{selected.vendor_name || "Unknown supplier"}</div>
                                  <div className="font-body-sm text-body-sm text-text-secondary mt-0.5">{selected.document_number || selected.document_id} · {ws?.name ?? "Workspace"}</div>
                                </div>
                                <div className="text-right">
                                  <div className="font-financial-amount-lg text-financial-amount-lg text-on-surface">{money(selected.amount, selected.currency)}</div>
                                  <div className="font-body-sm text-body-sm text-text-secondary">{selected.currency || "—"} · Due {dateLabel(selected.due_date)}</div>
                                </div>
                              </div>

                              <div className="flex flex-col gap-space-sm bg-surface-container-low p-space-md rounded-lg">
                                <span className="font-label-sm text-label-sm uppercase tracking-wider text-text-secondary font-semibold">Payment Reference Profile</span>
                                <div className="grid grid-cols-2 gap-y-3 gap-x-2 text-left">
                                  <div>
                                    <span className="font-body-sm text-body-sm text-text-secondary block">Supplier</span>
                                    <span className="font-title-sm text-title-sm text-on-surface">{selected.vendor_name || "—"}</span>
                                  </div>
                                  <div>
                                    <span className="font-body-sm text-body-sm text-text-secondary block">ERP bill reference</span>
                                    <span className="font-title-sm text-title-sm text-on-surface">{selected.erp_bill_id || "—"}</span>
                                  </div>
                                  <div className="col-span-2">
                                    <span className="font-body-sm text-body-sm text-text-secondary block">Due date</span>
                                    <span className="font-body-md text-body-md font-mono text-on-surface font-semibold bg-surface-white px-2 py-1 rounded inline-block mt-0.5 shadow-sm">{dateLabel(selected.due_date)}</span>
                                  </div>
                                  <div className="col-span-2">
                                    <span className="font-body-sm text-body-sm text-text-secondary block">Blocked reasons (server)</span>
                                    <span className="font-body-sm text-body-sm text-on-surface font-medium">{selected.blocked_reasons?.length ? selected.blocked_reasons.join(" · ") : "None reported"}</span>
                                  </div>
                                </div>
                                <p className="font-body-sm text-body-sm text-text-secondary">Beneficiary IBAN, BIC and rail are not exposed by the payment queue contract. Downloading a bank instruction file is gated until an approved export contract exists.</p>
                              </div>

                              {/* Structured instruction export — gated */}
                              <div className="flex flex-col gap-space-sm">
                                <span className="font-label-sm text-label-sm uppercase tracking-wider text-text-secondary font-semibold">Structured Instruction Export</span>
                                <div className="grid grid-cols-1 gap-2">
                                  <button type="button" onClick={() => setModal("sepa")} className="sf-focus h-10 px-3 rounded-lg border border-border-subtle bg-surface-white hover:bg-surface-container-low text-left font-title-sm text-title-sm text-on-surface flex items-center gap-2">
                                    <Icon name="download" className="text-[18px] text-text-secondary" /> Download SEPA XML (pain.001)
                                    <span className="ml-auto px-1.5 py-0.5 rounded bg-warning-bg text-warning-text font-label-sm text-label-sm">Gated</span>
                                  </button>
                                  <div className="grid grid-cols-2 gap-2">
                                    <button type="button" disabled title="Printable remittance advice export is not enabled." className="h-10 px-3 rounded-lg border border-border-subtle bg-surface-white text-left font-body-sm text-body-sm text-text-secondary flex items-center gap-2 opacity-60 cursor-not-allowed"><Icon name="picture_as_pdf" className="text-[18px]" /> Remittance Advice</button>
                                    <button type="button" disabled title="CSV record export is not enabled." className="h-10 px-3 rounded-lg border border-border-subtle bg-surface-white text-left font-body-sm text-body-sm text-text-secondary flex items-center gap-2 opacity-60 cursor-not-allowed"><Icon name="table_view" className="text-[18px]" /> Export CSV Record</button>
                                  </div>
                                </div>
                              </div>

                              {/* Manual status logging */}
                              <div className="flex flex-col gap-space-sm">
                                <span className="font-label-sm text-label-sm uppercase tracking-wider text-text-secondary font-semibold">Manual Status Logging (Customer Reported)</span>
                                {!canAuthorize && (
                                  <p role="status" className="font-body-sm text-body-sm text-warning-text bg-warning-bg rounded-lg px-3 py-2">
                                    {permsQuery.isLoading ? "Checking payment permissions…" : "You need payments:authorize in this workspace to record a manual payment status."}
                                  </p>
                                )}
                                <label className="flex flex-col gap-1">
                                  <span className="font-title-sm text-title-sm text-on-surface">Execution State (Disbursement Audit)</span>
                                  <select value={executionState} onChange={(e) => setExecutionState(e.target.value)} className="w-full h-11 px-3 bg-surface-container-low rounded-lg font-body-md text-body-md text-on-surface focus:outline-none focus:bg-surface-white">
                                    <option value="uploaded">Customer Reported: Uploaded to Bank</option>
                                    <option value="in_transit">Customer Reported: In Transit (Bank Accepted)</option>
                                    <option value="scheduled">Customer Reported: Scheduled for Future Date</option>
                                    <option value="rejected">Settlement Exception / Cancelled by Customer</option>
                                    <option value="paid">Provider-confirmed Paid (not available)</option>
                                  </select>
                                </label>
                                {executionState === "paid" && (
                                  <p className="font-body-sm text-body-sm text-text-secondary bg-surface-container-low rounded-lg px-3 py-2">
                                    InvoiAI cannot mark a bill as paid. Paid status requires a configured provider confirmation, and no provider rail is enabled in this release.
                                  </p>
                                )}
                                <label className="flex flex-col gap-1">
                                  <span className="font-title-sm text-title-sm text-on-surface">External Bank Reference / Trace ID</span>
                                  <input type="text" value={bankRef} onChange={(e) => setBankRef(e.target.value)} placeholder="Customer bank trace / ticket" className="w-full h-11 px-3 bg-surface-container-low rounded-lg font-body-md text-body-md text-on-surface focus:outline-none focus:bg-surface-white" />
                                </label>
                                <div className="grid grid-cols-2 gap-space-sm">
                                  <label className="flex flex-col gap-1">
                                    <span className="font-title-sm text-title-sm text-on-surface">Disbursement Date</span>
                                    <input type="date" value={valueDate} onChange={(e) => setValueDate(e.target.value)} className="w-full h-11 px-3 bg-surface-container-low rounded-lg font-body-md text-body-md text-on-surface focus:outline-none focus:bg-surface-white" />
                                  </label>
                                  <label className="flex flex-col gap-1">
                                    <span className="font-title-sm text-title-sm text-on-surface">Debited Account</span>
                                    <input type="text" value={account} onChange={(e) => setAccount(e.target.value)} placeholder="Customer account label" className="w-full h-11 px-3 bg-surface-container-low rounded-lg font-body-md text-body-md text-on-surface focus:outline-none focus:bg-surface-white" />
                                  </label>
                                </div>
                                {executionState === "rejected" && (
                                  <label className="flex flex-col gap-1">
                                    <span className="font-title-sm text-title-sm text-on-surface">Cancellation reason</span>
                                    <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for cancelling the instruction" className="w-full h-11 px-3 bg-surface-container-low rounded-lg font-body-md text-body-md text-on-surface focus:outline-none focus:bg-surface-white" />
                                  </label>
                                )}
                                <button
                                  type="button"
                                  disabled={!canAuthorize || !selected || schedule.isPending || cancelInstruction.isPending || executionState === "paid"}
                                  data-anchor="record-status" onClick={() => setConfirmStatus(true)}
                                  className="sf-focus w-full h-11 rounded-lg bg-primary-container text-on-primary font-title-sm text-title-sm hover:bg-secondary transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  <Icon name="how_to_reg" className="text-[18px]" /> {schedule.isPending || cancelInstruction.isPending ? "Recording…" : "Record Manual Payment Status"}
                                </button>
                                {latestInstruction && (
                                  <div className="font-body-sm text-body-sm text-text-secondary">
                                    Latest instruction: <span className="font-mono text-on-surface">{latestInstruction.status}</span> · {latestInstruction.payment_method || "manual"}
                                  </div>
                                )}
                              </div>

                              <div className="bg-surface-container-low p-space-md rounded-lg flex items-start gap-space-sm">
                                <Icon name="policy" className="text-[20px] text-text-secondary shrink-0 mt-0.5" />
                                <div className="flex flex-col gap-1">
                                  <span className="font-label-sm text-label-sm uppercase tracking-wider text-text-secondary font-semibold">Product Boundary &amp; Treasury Guardrails</span>
                                  <p className="font-body-sm text-body-sm text-text-secondary leading-relaxed">
                                    InvoiAI provides payment instruction formatting and manual status audit logging. Financial disbursements and actual fund transfers are executed exclusively via your authorized enterprise banking portal or ERP payment run.
                                  </p>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}

              {tab === "batches" && (
                <div className="mt-space-lg grid grid-cols-1 lg:grid-cols-12 gap-space-lg pb-space-2xl">
                  <div className="lg:col-span-8 flex flex-col gap-space-md">
                    <div className="bg-surface-white rounded-xl shadow-sm p-space-lg">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h2 className="font-headline-sm text-headline-sm text-on-surface">Generated Payment Batches</h2>
                          <p className="mt-1 font-body-md text-body-md text-text-secondary">
                            Payment batch lifecycle and SEPA XML generation are conditional capabilities. No approved batch API is enabled for this workspace, so no batch is created, stored, or listed here.
                          </p>
                        </div>
                        <button type="button" onClick={() => setModal("sepa")} className="sf-focus h-11 px-4 rounded-lg bg-primary-container text-on-primary font-title-sm text-title-sm flex items-center gap-2">
                          <Icon name="add_circle" className="text-[20px]" /> Generate New Batch ({rows.filter((r) => r.authorization_status === "authorized").length})
                        </button>
                      </div>
                      <div className="mt-space-md border border-dashed border-border-subtle rounded-xl p-space-lg text-center">
                        <Icon name="inventory_2" className="text-[32px] text-text-secondary" />
                        <h3 className="mt-2 font-title-md text-title-md text-on-surface">No batches available</h3>
                        <p className="mt-1 font-body-sm text-body-sm text-text-secondary max-w-xl mx-auto">
                          The batch endpoint is owner-gated. The approved worker contract remains the source of truth for bill export; InvoiAI does not store a batch lifecycle until that capability is approved.
                        </p>
                        <button type="button" onClick={() => setModal("sepa")} className="sf-focus mt-3 h-9 px-3 rounded-lg bg-surface-container-low text-on-surface font-title-sm text-title-sm">Open SEPA batch preview</button>
                      </div>
                    </div>
                    <div className="bg-surface-white rounded-xl shadow-sm overflow-hidden">
                      <div className="p-space-md border-b border-border-subtle flex items-center justify-between">
                        <h3 className="font-title-md text-title-md text-on-surface">Vouchers ready for batch</h3>
                        <span className="font-body-sm text-body-sm text-text-secondary">{kpis.authorized.count} ready</span>
                      </div>
                      <div className="overflow-x-auto sf-scroll-hide">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="bg-surface-container-low h-10 text-text-secondary font-label-sm text-label-sm uppercase tracking-wider">
                              <th className="px-3 py-2">Batch</th><th className="px-3 py-2">Voucher</th><th className="px-3 py-2">Supplier</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-surface-container">
                            {rows.filter((r) => r.authorization_status === "authorized").map((r) => (
                              <tr key={r.document_id} className="bg-surface-white hover:bg-surface-container-low">
                                <td className="px-3 py-2 font-body-sm text-body-sm text-text-secondary">Not batched</td>
                                <td className="px-3 py-2 font-title-sm text-title-sm text-on-surface">{r.document_number || r.document_id.slice(0, 8)}</td>
                                <td className="px-3 py-2 font-body-md text-body-md text-on-surface">{r.vendor_name || "Unknown supplier"}</td>
                                <td className="px-3 py-2 text-right font-financial-amount-md text-financial-amount-md">{money(r.amount, r.currency)}</td>
                                <td className="px-3 py-2"><span className="px-2.5 py-1 rounded-full bg-surface-container-low text-text-secondary font-label-sm text-label-sm">Ready for Export</span></td>
                              </tr>
                            ))}
                            {kpis.authorized.count === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center font-body-md text-body-md text-text-secondary">No authorized vouchers are waiting for a batch.</td></tr>}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                  <div className="lg:col-span-4 flex flex-col gap-space-md">
                    <div className="bg-surface-container-low rounded-xl p-space-lg">
                      <div className="flex items-center gap-2">
                        <Icon name="policy" className="text-primary text-[22px]" />
                        <h3 className="font-headline-sm text-headline-sm text-on-surface">Treasury Guardrails</h3>
                      </div>
                      <ul className="mt-space-md space-y-2 font-body-sm text-body-sm text-text-secondary">
                        <li className="flex gap-2"><Icon name="check_circle" className="text-[16px] text-success-text" /> No funds transmission or custody by InvoiAI</li>
                        <li className="flex gap-2"><Icon name="check_circle" className="text-[16px] text-success-text" /> SEPA XML generation stays gated until an approved contract exists</li>
                        <li className="flex gap-2"><Icon name="check_circle" className="text-[16px] text-success-text" /> Customer-reported statuses are logged in the payment instruction audit trail</li>
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {tab === "history" && (
                <div className="mt-space-lg grid grid-cols-1 lg:grid-cols-12 gap-space-lg pb-space-2xl">
                  <div className="lg:col-span-7 bg-surface-white rounded-xl shadow-sm p-space-lg">
                    <h2 className="font-headline-sm text-headline-sm text-on-surface">Remittance History &amp; Audit</h2>
                    <p className="mt-1 font-body-md text-body-md text-text-secondary">Instruction events for the selected voucher, returned by the payment instruction audit trail.</p>
                    {!selected ? (
                      <p className="mt-space-md font-body-md text-body-md text-text-secondary">Select a voucher in Approved Vouchers to see its instruction history.</p>
                    ) : instructions.isLoading ? (
                      <p className="mt-space-md font-body-md text-body-md text-text-secondary">Loading instructions…</p>
                    ) : instructions.isError ? (
                      <div role="alert" className="mt-space-md bg-error-bg text-error-text rounded-lg p-3 font-body-sm text-body-sm">Payment instructions could not be read for this voucher.</div>
                    ) : (instructions.data ?? []).length === 0 ? (
                      <p className="mt-space-md font-body-md text-body-md text-text-secondary">No payment instruction exists yet for {selected.document_number || selected.vendor_name}. Use Record Manual Payment Status to start the customer-reported workflow.</p>
                    ) : (
                      <div className="mt-space-md flex flex-col gap-space-sm">
                        {(instructions.data ?? []).map((ins) => (
                          <div key={ins.id} className="border border-border-subtle rounded-lg p-3 flex items-center justify-between gap-3">
                            <div>
                              <div className="font-title-sm text-title-sm text-on-surface">{ins.status.replace(/_/g, " ")}</div>
                              <div className="font-body-sm text-body-sm text-text-secondary">{ins.payment_method || "manual"} · {money(ins.amount, ins.currency)} · created {dateLabel(ins.created_at)}</div>
                            </div>
                            <span className="font-mono font-label-sm text-label-sm text-text-secondary">{ins.id.slice(0, 8)}</span>
                          </div>
                        ))}
                        {events.isLoading ? <p className="font-body-sm text-body-sm text-text-secondary">Loading events…</p> : (events.data ?? []).map((ev) => (
                          <div key={ev.id} className="flex items-start gap-2 font-body-sm text-body-sm">
                            <Icon name="history" className="text-[16px] text-text-secondary" />
                            <span><strong className="text-on-surface">{ev.to_status.replace(/_/g, " ")}</strong>{ev.reason ? ` — ${ev.reason}` : ""} · {new Date(ev.created_at).toLocaleString("en-GB")}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="lg:col-span-5 bg-surface-container-low rounded-xl p-space-lg">
                    <h3 className="font-headline-sm text-headline-sm text-on-surface">Audit boundary</h3>
                    <p className="mt-space-sm font-body-sm text-body-sm text-text-secondary leading-relaxed">
                      The global remittance archive (CSV import history, bank statements, provider confirmations) is not an approved backend capability in this release. Only instruction events returned for the selected voucher are shown.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ───────────────────────── modals ───────────────────────── */}
      {modal === "sepa" && (
        <SepaBatchModal
          rows={batchRows}
          currency={queueCurrency}
          workspaceName={ws?.name ?? "Workspace"}
          bankRef={bankRef}
          setBankRef={setBankRef}
          onClose={() => setModal(null)}
          onGenerate={() => setModal("compiling")}
        />
      )}
      {modal === "compiling" && <SepaCompilingModal onClose={() => setModal(null)} />}
      {modal === "sanctions" && selectedBlocked && (
        <SanctionsModal row={selectedBlocked} onClose={() => setModal(null)} onRemediate={() => setModal("remediate")} />
      )}
      {modal === "remediate" && selectedBlocked && (
        <RemediateModal row={selectedBlocked} onClose={() => setModal(null)} />
      )}
      {confirmStatus && selected && (
        <ConfirmDialog
          title={willCancel ? "Cancel this payment instruction?" : "Record this customer-reported payment status?"}
          consequence={
            willCancel
              ? "The existing payment instruction for this voucher is cancelled and the reason is written to its audit trail. Nothing is sent to a bank."
              : `The status \u201c${EXECUTION_LABEL[executionState] ?? executionState}\u201d is written to this voucher's payment instruction audit trail. This is a customer-reported status, not a bank settlement.`
          }
          detail={[
            { label: "Supplier", value: selected.vendor_name || "Unknown supplier" },
            { label: "Voucher", value: selected.document_number || selected.document_id.slice(0, 8) },
            { label: "Amount", value: money(selected.amount, selected.currency) },
            { label: willCancel ? "Cancellation reason" : "Value / execution date", value: willCancel ? (reason.trim() || "Not provided") : dateLabel(valueDate) },
          ]}
          confirmAnchor="confirm-status"
          confirmLabel={willCancel ? "Cancel payment instruction" : "Record status"}
          intent={willCancel ? "danger" : "primary"}
          busy={schedule.isPending || cancelInstruction.isPending}
          onConfirm={() => void submitManualStatus()}
          onCancel={() => setConfirmStatus(false)}
        />
      )}
      {modal === "remittance" && (
        <RemittanceImportModal
          fileName={fileName}
          headers={csvHeaders}
          csvRows={csvRows}
          error={csvError}
          rows={rows}
          onChoose={() => fileRef.current?.click()}
          onFile={onRemittanceFile}
          onClose={() => { setModal(null); setFileName(null); setCsvHeaders([]); setCsvRows([]); setCsvError(null); }}
        />
      )}
      <input ref={fileRef} type="file" accept=".csv,.tsv,text/csv" className="hidden" aria-hidden="true" onChange={(e) => onRemittanceFile(e.target.files?.[0] ?? null)} />
    </div>
  );
}

function KpiCard({ label, icon, value, foot, dot }: { label: string; icon: string; value: string; foot: string; dot?: boolean }) {
  return (
    <div className="bg-surface-white rounded-xl p-space-md shadow-sm flex flex-col justify-between">
      <div className="flex items-center justify-between text-text-secondary mb-2">
        <span className="font-label-sm text-label-sm uppercase tracking-wider">{label}</span>
        <div className="w-8 h-8 rounded-lg bg-surface-container flex items-center justify-center text-primary">
          <Icon name={icon} className="text-[18px]" />
        </div>
      </div>
      <div className="flex flex-col">
        <span className="font-financial-amount-lg text-financial-amount-lg text-on-surface">{value}</span>
        <span className="mt-1 font-body-sm text-body-sm text-text-secondary flex items-center gap-1">
          {dot && <span className="inline-block w-2 h-2 rounded-full bg-primary-container" />}
          {foot}
        </span>
      </div>
    </div>
  );
}

/** Screen-reader-safe sort indicator; nothing is drawn until the column is active. */
function SortGlyph({ active, direction }: { active: boolean; direction: PaymentSortDirection }) {
  return (
    <span aria-hidden="true" className={`material-symbols-outlined text-[14px] ${active ? "text-primary" : "opacity-0"}`}>
      {direction === "asc" ? "arrow_upward" : "arrow_downward"}
    </span>
  );
}

function SortHeader({ label, sortKey, activeKey, direction, onSort, align }: { label: string; sortKey: PaymentSortKey; activeKey: PaymentSortKey | null; direction: PaymentSortDirection; onSort: (key: PaymentSortKey) => void; align?: "center" }) {
  const active = activeKey === sortKey;
  return (
    <th
      className={`px-3 py-2${align === "center" ? " text-center" : ""}`}
      aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        title={`Sort by ${label.toLowerCase()}`}
        className="sf-focus inline-flex items-center gap-1 font-label-sm text-label-sm uppercase tracking-wider hover:text-on-surface"
      >
        {label}
        <SortGlyph active={active} direction={direction} />
      </button>
    </th>
  );
}

function TabButton({ active, onClick, label, count, anchor }: { active: boolean; onClick: () => void; label: string; count?: number; anchor?: string }) {
  return (
    <button
      type="button"
      data-anchor={anchor}
      onClick={onClick}
      aria-selected={active}
      role="tab"
      className={`h-11 px-3 flex items-center gap-2 font-title-sm text-title-sm border-b-2 transition-colors ${active ? "border-primary-container text-primary" : "border-transparent text-text-secondary hover:text-on-surface"}`}
    >
      {label}
      {typeof count === "number" && <span className="px-1.5 py-0.5 rounded-full bg-surface-container-low text-text-secondary font-label-sm text-label-sm">{count}</span>}
    </button>
  );
}

function SepaBatchModal({ rows, currency, workspaceName, bankRef, setBankRef, onClose, onGenerate }: { rows: PaymentQueueRow[]; currency: string | null; workspaceName: string; bankRef: string; setBankRef: (v: string) => void; onClose: () => void; onGenerate: () => void }) {
  // A pain.001 message carries one currency, so the payload total is stated per
  // currency instead of being summed into a single figure.
  const totals = totalsByCurrency(rows);
  const mixed = totals.length > 1;
  const total = formatCurrencyTotals(rows, money);
  return (
    <ModalShell onClose={onClose} wide label="Generate SEPA Payment Instruction Batch">
      <div className="flex">
        <div className="flex-1 min-w-0 p-space-lg flex flex-col gap-space-md">
          <div className="pr-12">
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-surface-container text-primary font-label-sm text-label-sm">ISO 20022</div>
            <h2 className="mt-2 font-headline-md text-headline-md text-on-surface">Generate SEPA pain.001.001.03 Payment Instruction Batch</h2>
            <p className="mt-1 font-body-sm text-body-sm text-text-secondary">Batch identifier is assigned by the server when a batch contract is enabled · {workspaceName}</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-space-sm">
            <div className="p-space-md rounded-xl bg-surface-container-low">
              <div className="flex items-center gap-2 font-label-sm text-label-sm uppercase tracking-wider text-text-secondary"><Icon name="account_tree" className="text-[18px]" /> Debiting account (Originator)</div>
              <div className="mt-2 font-title-sm text-title-sm text-on-surface">{workspaceName}</div>
              <div className="font-body-sm text-body-sm text-text-secondary">Account details are held server-side and not exposed to the browser.</div>
            </div>
            <div className="p-space-md rounded-xl bg-surface-container-low">
              <div className="flex items-center gap-2 font-label-sm text-label-sm uppercase tracking-wider text-text-secondary"><Icon name="event_upcoming" className="text-[18px]" /> Execution date &amp; specification</div>
              <label className="mt-2 block font-body-sm text-body-sm text-text-secondary">Requested execution date
                <input type="date" defaultValue={todayIso()} className="mt-1 w-full h-10 px-2 rounded-lg bg-surface-white font-body-md text-body-md text-on-surface" />
              </label>
              <div className="mt-2 font-body-sm text-body-sm text-text-secondary">
                Charge bearer: SLEV / Shared · Voucher count: {rows.length} · Batch currency:{" "}
                {mixed ? `${totals.map((t) => t.currency).join(" + ")} (one message per currency)` : currency ?? "—"}
              </div>
            </div>
          </div>
          <div className="border border-border-subtle rounded-xl overflow-hidden">
            <div className="p-space-md flex items-center justify-between bg-surface-container-low">
              <div className="flex items-center gap-2 font-title-md text-title-md text-on-surface"><Icon name="receipt_long" className="text-[20px]" /> Included Vouchers in Batch Payload</div>
              <span className="font-title-sm text-title-sm text-on-surface">Total: {total}</span>
            </div>
            <div className="overflow-x-auto sf-scroll-hide">
              <table className="w-full text-left border-collapse">
                <thead><tr className="h-10 bg-surface-container-low/60 text-text-secondary font-label-sm text-label-sm uppercase tracking-wider"><th className="px-3 py-2">Beneficiary</th><th className="px-3 py-2">Voucher ref</th><th className="px-3 py-2">Due</th><th className="px-3 py-2 text-right">Payable amount</th></tr></thead>
                <tbody className="divide-y divide-surface-container">
                  {rows.map((r) => (
                    <tr key={r.document_id}>
                      <td className="px-3 py-2"><div className="font-title-sm text-title-sm text-on-surface">{r.vendor_name || "Unknown supplier"}</div><div className="font-body-sm text-body-sm font-mono text-text-secondary">{r.erp_bill_id || "ERP ref —"}</div></td>
                      <td className="px-3 py-2 font-mono font-body-sm text-body-sm text-on-surface">{r.document_number || r.document_id.slice(0, 8)}</td>
                      <td className="px-3 py-2 font-body-sm text-body-sm text-text-secondary">{dateLabel(r.due_date)}</td>
                      <td className="px-3 py-2 text-right font-financial-amount-md text-financial-amount-md">{money(r.amount, r.currency)}</td>
                    </tr>
                  ))}
                  {rows.length === 0 && <tr><td colSpan={4} className="px-3 py-6 text-center font-body-sm text-body-sm text-text-secondary">No authorized vouchers are eligible for a batch.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
          <div className="bg-surface-container-low rounded-xl p-lg p-space-md">
            <div className="flex items-center gap-2 font-title-sm text-title-sm text-on-surface"><Icon name="code" className="text-[18px]" /> ISO 20022 XML Schema Inspector</div>
            <p className="mt-1 font-body-sm text-body-sm text-text-secondary">
              SEPA XML payload generation is gated: no approved backend contract produces a signed pain.001 file in this release. No XML, checksum or hash is generated in the browser.
            </p>
          </div>
          <div className="pt-2 flex flex-wrap items-center justify-between gap-space-md">
            <div className="flex items-center gap-space-sm">
              <button type="button" disabled title="Remittance CSV export is gated." className="h-11 px-4 rounded-lg bg-surface-white border border-border-subtle text-text-secondary font-title-sm text-title-sm flex items-center gap-2 opacity-60 cursor-not-allowed"><Icon name="table_view" className="text-[18px]" /> Export Remittance CSV</button>
              <button type="button" disabled title="Handoff tracking requires a generated batch." className="h-11 px-4 rounded-lg bg-surface-container-high text-text-secondary font-title-sm text-title-sm flex items-center gap-2 opacity-60 cursor-not-allowed"><Icon name="send_and_archive" className="text-[18px]" /> Mark as Handoff Sent to Bank</button>
            </div>
            <div className="flex items-center gap-space-sm">
              <button type="button" onClick={onClose} className="h-11 px-4 rounded-lg text-text-secondary hover:text-on-surface hover:bg-surface-container-low font-title-sm text-title-sm">Cancel</button>
              <button type="button" data-anchor="sepa-generate" onClick={onGenerate} className="h-11 px-5 rounded-lg bg-primary-container text-on-primary font-title-sm text-title-sm hover:bg-primary transition-all flex items-center gap-2 shadow-md"><Icon name="download" className="text-[20px]" /> Generate &amp; Download SEPA XML</button>
            </div>
          </div>
        </div>
        <div className="hidden lg:flex w-80 bg-surface-container-low flex-col justify-between p-space-lg rounded-r-2xl">
          <div className="space-y-space-md">
            <div className="flex items-center gap-2"><Icon name="policy" className="text-primary text-[22px]" /><h3 className="font-headline-sm text-headline-sm text-on-surface">Treasury Guardrails</h3></div>
            <label className="flex flex-col gap-1 font-body-sm text-body-sm text-text-secondary">Customer trace reference
              <input value={bankRef} onChange={(e) => setBankRef(e.target.value)} placeholder="Optional customer reference" className="h-10 px-2 rounded-lg bg-surface-white font-body-md text-body-md text-on-surface" />
            </label>
            <ul className="space-y-2 font-body-sm text-body-sm text-text-secondary">
              <li className="flex gap-2"><Icon name="check_circle" className="text-[16px] text-success-text" /> No transfer execution from InvoiAI</li>
              <li className="flex gap-2"><Icon name="check_circle" className="text-[16px] text-success-text" /> Server-side signing required before download</li>
              <li className="flex gap-2"><Icon name="check_circle" className="text-[16px] text-success-text" /> Batch lifecycle is owner-gated</li>
            </ul>
          </div>
          <div className="rounded-lg bg-success-bg text-success-text px-3 py-2 font-body-sm text-body-sm">Guardrail engine active</div>
        </div>
      </div>
    </ModalShell>
  );
}

function SepaCompilingModal({ onClose }: { onClose: () => void }) {
  return (
    <ModalShell onClose={onClose} label="Generating SEPA XML Instruction Package">
      <div className="p-space-lg flex flex-col gap-space-md">
        <div className="flex items-center gap-2 font-label-sm text-label-sm uppercase tracking-wider text-primary"><span className="sf-pulse w-2 h-2 rounded-full bg-primary-container" /> Generating SEPA XML Instruction Package</div>
        <h2 className="font-headline-md text-headline-md text-on-surface">SEPA XML compiling &amp; in-progress state</h2>
        <p className="font-body-md text-body-md text-text-secondary">Statuses below describe the compiling sequence. No compilation completes in this release because SEPA batch export is gated by the backend contract.</p>
        <div className="border border-border-subtle rounded-xl divide-y divide-border-subtle">
          {[
            ["Validating included vouchers", "done", "check_circle"],
            ["Serializing ISO 20022 pain.001 structure", "gated", "lock"],
            ["Signing package with server key", "gated", "lock"],
            ["Preparing download", "gated", "lock"],
          ].map(([label, state, icon]) => (
            <div key={label} className="flex items-center justify-between px-4 py-3">
              <span className="flex items-center gap-2 font-title-sm text-title-sm text-on-surface"><Icon name={icon} className="text-[18px] text-text-secondary" /> {label}</span>
              <span className={`px-2.5 py-1 rounded-full font-label-sm text-label-sm ${state === "done" ? "bg-success-bg text-success-text" : "bg-warning-bg text-warning-text"}`}>{state === "done" ? "Validated" : "Gated"}</span>
            </div>
          ))}
        </div>
        <div role="status" className="bg-warning-bg text-warning-text rounded-lg p-3 font-body-sm text-body-sm">
          SEPA generation is not enabled by an approved backend contract in this release. No file was created or downloaded.
        </div>
        <div className="flex justify-end"><button type="button" onClick={onClose} className="h-11 px-4 rounded-lg bg-surface-container-low text-on-surface font-title-sm text-title-sm">Close</button></div>
      </div>
    </ModalShell>
  );
}

function RemediateModal({ row, onClose }: { row: PaymentQueueRow; onClose: () => void }) {
  return (
    <ModalShell onClose={onClose} label="Remediate Creditor Banking Profile">
      <div className="p-space-lg flex flex-col gap-space-md">
        <div className="pr-12">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-warning-bg text-warning-text font-label-sm text-label-sm"><Icon name="troubleshoot" className="text-[16px]" /> BLOCKED</div>
          <h2 className="mt-2 font-headline-sm text-headline-sm text-on-surface">Remediate Creditor Banking Profile</h2>
          <p className="mt-1 font-body-sm text-body-sm text-text-secondary">{row.vendor_name || "Supplier"} · Voucher {row.document_number || row.document_id.slice(0, 8)} ({money(row.amount, row.currency)})</p>
        </div>
        <div className="p-space-md rounded-xl bg-surface-container-low">
          <div className="flex items-center gap-2 font-title-sm text-title-sm text-on-surface"><Icon name="warning" className="text-[18px] text-warning-text" /> Root cause</div>
          <ul className="mt-2 space-y-1 font-body-md text-body-md text-on-surface">
            {(row.blocked_reasons ?? []).map((r) => <li key={r}>• {r}</li>)}
            {(row.blocked_reasons ?? []).length === 0 && <li>The server did not return a reason.</li>}
          </ul>
        </div>
        <div className="p-space-md rounded-xl border border-dashed border-border-subtle">
          <div className="font-title-sm text-title-sm text-on-surface">Resolution</div>
          <p className="mt-1 font-body-sm text-body-sm text-text-secondary">
            Updating beneficiary bank details, switching payment rails or re-releasing a batch requires approved server actions. Use the voucher processing page, where the authorized correction and re-approval path lives. No instruction file is generated here.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link href={`/dashboard/document/${encodeURIComponent(row.document_id)}/ap-processing?returnTo=/dashboard/ap/payments&returnLabel=Payment%20Instructions`} className="sf-focus h-10 px-3 rounded-lg bg-primary-container text-on-primary font-title-sm text-title-sm inline-flex items-center gap-2"><Icon name="open_in_new" className="text-[18px]" /> Open voucher processing</Link>
            <button type="button" disabled title="Vendor bank-detail editing is not part of the AP MVP." className="h-10 px-3 rounded-lg bg-surface-container-low text-text-secondary font-title-sm text-title-sm opacity-60 cursor-not-allowed">Edit beneficiary bank details (not available)</button>
          </div>
        </div>
        <div className="flex justify-end"><button type="button" onClick={onClose} className="h-11 px-4 rounded-lg bg-surface-container-low text-on-surface font-title-sm text-title-sm">Close</button></div>
      </div>
    </ModalShell>
  );
}

function RemittanceImportModal({ fileName, headers, csvRows, error, rows, onChoose, onFile, onClose }: { fileName: string | null; headers: string[]; csvRows: Record<string, string>[]; error: string | null; rows: PaymentQueueRow[]; onChoose: () => void; onFile: (f: File | null) => void; onClose: () => void }) {
  const matched = csvRows.map((r) => {
    const cell = Object.values(r).find((v) => rows.some((q) => q.document_number && v.includes(q.document_number)));
    const row = cell ? rows.find((q) => q.document_number && cell.includes(q.document_number!)) : undefined;
    return { r, row };
  });
  const matchCount = matched.filter((m) => m.row).length;
  return (
    <ModalShell onClose={onClose} wide label="Import Remittance Confirmation & Bank Reconciliation Schedule">
      <div className="p-space-lg flex flex-col gap-space-md">
        <div className="pr-12">
          <h2 className="font-headline-md text-headline-md text-on-surface">Import Remittance Confirmation &amp; Bank Reconciliation Schedule</h2>
          <p className="mt-1 font-body-sm text-body-sm text-text-secondary">{rows[0]?.document_number?.split("-")[0] ? "" : ""}Upload a clearing report or statement export (CSV/TSV) to preview customer-reported settlement matches. Bulk apply is gated in this release.</p>
        </div>
        <div className="border-2 border-dashed border-border-strong rounded-xl p-space-lg text-center bg-surface-container-low/40">
          <Icon name="cloud_upload" className="text-[32px] text-primary" />
          <p className="mt-2 font-title-sm text-title-sm text-on-surface">Drag &amp; drop bank statement or clearing CSV here, or browse files</p>
          <p className="mt-1 font-body-sm text-body-sm text-text-secondary">Standard clearing CSV/TSV up to 25MB. Files are parsed in your browser only and are not uploaded.</p>
          <button type="button" onClick={onChoose} className="sf-focus mt-3 h-10 px-4 rounded-lg bg-surface-white border border-border-subtle font-title-sm text-title-sm text-on-surface">Browse files</button>
          {fileName && (
            <div className="mt-3 flex items-center justify-center gap-2 font-body-sm text-body-sm text-on-surface">
              <Icon name="csv" className="text-[18px] text-success-text" /> {fileName}
              <button type="button" onClick={() => onFile(null)} className="text-text-secondary hover:text-on-surface" aria-label="Remove file"><Icon name="close" className="text-[16px]" /></button>
            </div>
          )}
        </div>
        {error && <div role="alert" className="bg-error-bg text-error-text rounded-lg p-3 font-body-sm text-body-sm">{error}</div>}
        {headers.length > 0 && (
          <>
            <div className="flex flex-wrap items-center gap-2 font-body-sm text-body-sm text-text-secondary">
              <Icon name="schema" className="text-[18px]" /> Detected columns: {headers.map((h) => <span key={h} className="px-2 py-0.5 rounded bg-surface-container-low text-on-surface font-mono">{h}</span>)}
            </div>
            <div className="flex items-center justify-between">
              <h3 className="font-title-sm text-title-sm text-on-surface">Parsed file reconciliation preview</h3>
              <div className="flex items-center gap-2 font-body-sm text-body-sm"><span className="px-2 py-0.5 rounded-full bg-success-bg text-success-text">{matchCount} matched</span><span className="px-2 py-0.5 rounded-full bg-warning-bg text-warning-text">{csvRows.length - matchCount} unmatched</span></div>
            </div>
            <div className="border border-border-subtle rounded-xl overflow-x-auto sf-scroll-hide">
              <table className="w-full text-left border-collapse">
                <thead><tr className="h-10 bg-surface-container-low text-text-secondary font-label-sm text-label-sm uppercase tracking-wider">{headers.map((h) => <th key={h} className="px-3 py-2">{h}</th>)}<th className="px-3 py-2">Matched voucher</th></tr></thead>
                <tbody className="divide-y divide-surface-container">
                  {matched.map(({ r, row }, i) => (
                    <tr key={i}>{headers.map((h) => <td key={h} className="px-3 py-2 font-body-sm text-body-sm text-on-surface font-mono">{r[h]}</td>)}<td className="px-3 py-2 font-body-sm text-body-sm">{row ? <span className="text-success-text">{row.document_number} · {row.vendor_name}</span> : <span className="text-warning-text">No match</span>}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <div className="bg-surface-container-low rounded-xl p-space-md flex items-start gap-2 font-body-sm text-body-sm text-text-secondary">
          <Icon name="shield" className="text-[18px] text-text-secondary shrink-0" /> Bulk remittance import and automatic status transitions require an approved backend import contract. In this release, record each status per voucher with Record Manual Payment Status.
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="h-11 px-4 rounded-lg text-text-secondary hover:bg-surface-container-low font-title-sm text-title-sm">Cancel</button>
          <button type="button" disabled title="Bulk settlement apply is gated in this release." className="h-11 px-4 rounded-lg bg-surface-container-low text-text-secondary font-title-sm text-title-sm border border-border-subtle opacity-60 cursor-not-allowed">Simulate Dry Run (gated)</button>
          <button type="button" disabled title="Bulk settlement apply is gated in this release." className="h-11 px-4 rounded-lg bg-primary-container/60 text-on-primary font-title-sm text-title-sm cursor-not-allowed">Confirm &amp; Apply Bulk Settlement (gated)</button>
        </div>
      </div>
    </ModalShell>
  );
}

function HandoffView(props: {
  row: PaymentQueueRow;
  instruction: { id: string; status: string; payment_method?: string | null; scheduled_date?: string | null; amount: number; currency: string; created_at: string } | null;
  events: { id: string; to_status: string; reason?: string | null; created_at: string }[];
  eventsLoading: boolean;
  canAuthorize: boolean;
  executionState: string;
  setExecutionState: (v: string) => void;
  bankRef: string;
  setBankRef: (v: string) => void;
  valueDate: string;
  setValueDate: (v: string) => void;
  account: string;
  setAccount: (v: string) => void;
  reason: string;
  setReason: (v: string) => void;
  pending: boolean;
  canReconcile: boolean;
  reconcilePending: boolean;
  /** A durable attempt with no established outcome exists for this bill. */
  unresolved: boolean;
  /** Read-only recovery: re-read the instructions, never re-submit. */
  onCheckStatus: () => void;
  onSubmit: () => void;
  onBack: () => void;
  onReconcile: () => void | Promise<void>;
}) {
  const { row } = props;
  const options: [string, string, string, string][] = [
    ["uploaded", "cloud_upload", "Uploaded to Bank", "Customer reported handoff — pending bank authorization"],
    ["in_transit", "check_circle", "In Transit / Cleared", "Customer reported: bank accepted, not independently verified"],
    ["paid", "task_alt", "Executed / Debited", "Not available — requires a provider confirmation"],
    ["scheduled", "schedule", "Scheduled for Future Date", "Customer reported future-dated instruction"],
    ["rejected", "error", "Gateway Issue / Cancelled", "Cancel the existing payment instruction with a reason"],
  ];
  return (
    <div className="w-full bg-page-bg min-h-screen">
      <div className="p-space-lg max-w-5xl mx-auto flex flex-col gap-space-lg">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <nav className="flex items-center gap-2 font-body-sm text-body-sm text-text-secondary">
            <button type="button" onClick={props.onBack} className="hover:text-on-surface flex items-center gap-1"><Icon name="chevron_left" className="text-[16px]" /> Payment Instructions</button>
            <Icon name="chevron_right" className="text-[14px]" />
            <span className="font-title-sm text-title-sm text-on-surface">Record External Banking Status Handoff</span>
          </nav>
          <span className="px-2.5 py-1 rounded-full bg-surface-container text-primary font-label-sm text-label-sm">Customer-reported · not independently verified</span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="font-label-sm text-label-sm uppercase tracking-wider text-text-secondary">Payment instruction handoff</span>
          <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight break-words">{row.document_number || row.document_id.slice(0, 8)}</h1>
          <p className="font-body-md text-body-md text-text-secondary">{row.vendor_name || "Unknown supplier"} · {money(row.amount, row.currency)} · Due {dateLabel(row.due_date)}</p>
        </div>
        <div className="bg-surface-white rounded-xl shadow-sm p-space-lg flex flex-col gap-space-md">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-title-md text-title-md text-on-surface">Export status</div>
              <div className="font-body-sm text-body-sm text-text-secondary">SEPA/CSV instruction export is gated. No export file has been produced in this release.</div>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-warning-bg text-warning-text font-label-sm text-label-sm">Export gated</span>
          </div>
          <div className="bg-surface-container-low rounded-lg p-space-md flex items-start gap-2 font-body-sm text-body-sm text-text-secondary">
            <Icon name="info" className="text-[18px] shrink-0" /> InvoiAI prepares instruction artifacts and exports. Payment transfers are executed externally in your corporate banking portal or ERP payment program. Use this form to track handoff state in the audit trail.
          </div>
          <h2 className="font-title-md text-title-md text-on-surface">Record External Banking Status Handoff</h2>
          {!props.canAuthorize && <p role="status" className="bg-warning-bg text-warning-text rounded-lg px-3 py-2 font-body-sm text-body-sm">You need payments:authorize to record a manual payment status.</p>}
          <fieldset className="grid grid-cols-1 md:grid-cols-2 gap-2">
            <legend className="font-title-sm text-title-sm text-on-surface mb-1">Current Banking Gateway Status *</legend>
            {options.map(([value, icon, label, sub]) => (
              <label key={value} className={`flex items-start gap-2 p-3 rounded-lg border cursor-pointer ${props.executionState === value ? "border-primary-container bg-surface-container-low" : "border-border-subtle bg-surface-white"}`}>
                <input type="radio" name="execution-state" value={value} checked={props.executionState === value} onChange={() => props.setExecutionState(value)} className="mt-1" />
                <span className="flex-1">
                  <span className="flex items-center gap-1.5 font-title-sm text-title-sm text-on-surface"><Icon name={icon} className="text-[18px]" /> {label}</span>
                  <span className="font-body-sm text-body-sm text-text-secondary">{sub}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <label className="flex flex-col gap-1">
            <span className="font-title-sm text-title-sm text-on-surface">Bank Reference / Batch ID</span>
            <input value={props.bankRef} onChange={(e) => props.setBankRef(e.target.value)} placeholder="Customer bank trace / ticket" className="h-11 px-3 rounded-lg bg-surface-container-low font-body-md text-body-md text-on-surface" />
          </label>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-space-sm">
            <label className="flex flex-col gap-1">
              <span className="font-title-sm text-title-sm text-on-surface">Value / Execution Date *</span>
              <input type="date" value={props.valueDate} onChange={(e) => props.setValueDate(e.target.value)} className="h-11 px-3 rounded-lg bg-surface-container-low font-body-md text-body-md text-on-surface" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-title-sm text-title-sm text-on-surface">Debited Account</span>
              <input value={props.account} onChange={(e) => props.setAccount(e.target.value)} placeholder="Customer account label" className="h-11 px-3 rounded-lg bg-surface-container-low font-body-md text-body-md text-on-surface" />
            </label>
          </div>
          {props.executionState === "rejected" && (
            <label className="flex flex-col gap-1">
              <span className="font-title-sm text-title-sm text-on-surface">Cancellation reason *</span>
              <input value={props.reason} onChange={(e) => props.setReason(e.target.value)} placeholder="Reason for cancelling the payment instruction" className="h-11 px-3 rounded-lg bg-surface-container-low font-body-md text-body-md text-on-surface" />
            </label>
          )}
          {props.executionState === "paid" && (
            <p className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-text-secondary">InvoiAI never marks a bill paid from a manual update. Paid status requires provider confirmation; no provider rail is enabled in this release.</p>
          )}
          {props.unresolved && (
            <div role="alert" className="bg-warning-bg text-warning-text rounded-lg px-3 py-2.5 flex flex-col gap-2">
              <p className="font-body-sm text-body-sm">{UNRESOLVED_ATTEMPT_MESSAGE}</p>
              <button
                type="button"
                onClick={props.onCheckStatus}
                className="sf-focus self-start h-9 px-3 rounded-lg bg-surface-white text-on-surface border border-border-subtle font-title-sm text-title-sm"
              >
                Check the recorded status (read only)
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" onClick={props.onBack} className="h-11 px-4 rounded-lg text-text-secondary hover:bg-surface-container-low font-title-sm text-title-sm">Back</button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!props.canReconcile || props.reconcilePending}
                title={props.canReconcile ? "Ask the provider rail to confirm the final status" : "Provider reconciliation needs a submitted instruction with a provider payment reference."}
                onClick={() => void props.onReconcile()}
                className="min-h-[44px] h-auto px-4 py-2.5 rounded-lg bg-surface-container-low text-on-surface font-title-sm text-title-sm leading-5 whitespace-normal text-center disabled:text-text-secondary disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {props.reconcilePending ? "Checking provider…" : "Reconcile with provider"}
              </button>
              <button type="button" disabled={!props.canAuthorize || props.pending || props.executionState === "paid" || props.unresolved} title={props.unresolved ? UNRESOLVED_ATTEMPT_MESSAGE : undefined} onClick={props.onSubmit} className="sf-focus min-h-[44px] h-auto px-5 py-2.5 rounded-lg bg-primary-container text-on-primary font-title-sm text-title-sm leading-5 whitespace-normal text-center flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"><Icon name={props.pending ? "progress_activity" : "verified"} className="text-[18px]" /> {props.pending ? "Recording…" : "Record Banking Status"}</button>
            </div>
          </div>
        </div>
        <div className="bg-surface-white rounded-xl shadow-sm p-space-lg flex flex-col gap-2">
          <h2 className="font-title-md text-title-md text-on-surface">Instruction audit trail</h2>
          {props.instruction ? (
            <div className="font-body-sm text-body-sm text-text-secondary">Current instruction: <span className="font-mono text-on-surface">{props.instruction.status}</span> · {props.instruction.payment_method || "manual"} · {money(props.instruction.amount, props.instruction.currency)}</div>
          ) : (
            <p className="font-body-sm text-body-sm text-text-secondary">No payment instruction exists yet. Submitting a supported status starts the customer-reported instruction workflow.</p>
          )}
          {props.eventsLoading ? <p className="font-body-sm text-body-sm text-text-secondary">Loading events…</p> : props.events.length === 0 ? (
            <p className="font-body-sm text-body-sm text-text-secondary">No instruction events recorded.</p>
          ) : props.events.map((ev) => (
            <div key={ev.id} className="flex items-start gap-2 font-body-sm text-body-sm">
              <Icon name="history" className="text-[16px] text-text-secondary" />
              <span><strong className="text-on-surface">{ev.to_status.replace(/_/g, " ")}</strong>{ev.reason ? ` — ${ev.reason}` : ""} · {new Date(ev.created_at).toLocaleString("en-GB")}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
