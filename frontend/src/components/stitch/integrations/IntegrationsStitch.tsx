"use client";

import "@/app/stitch-features.css";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  useIntegrations,
  useSyncSuppliers,
  useAPActionAccess,
} from "@/hooks/useAP";
import {
  accountingTaxMappingsApi,
  integrationsApi,
  erpSyncApi,
  type AccountingTaxMapping,
  type IntegrationConnection,
  type IntegrationProvider,
  type ErpSyncState,
} from "@/api/ap";
import { getErrorMessage } from "@/api/client";
import { useAppStore } from "@/store/useAppStore";
import { readSupplierImportSummary } from "@/lib/supplierSync";
import { readConnections, unsupportedStateNote } from "@/lib/integrationsView";

const Icon = ({ name, className = "text-[18px]" }: { name: string; className?: string }) => (
  <span aria-hidden="true" className={`material-symbols-outlined ${className}`}>{name}</span>
);

const PROVIDER_LABEL: Record<string, string> = {
  quickbooks: "QuickBooks Online",
  xero: "Xero",
  sage: "Sage Accounting",
  netsuite: "Oracle NetSuite",
  sap: "SAP S/4HANA",
};

const STATE_TONE: Record<ErpSyncState, string> = {
  succeeded: "bg-success-bg text-success-text",
  failed: "bg-error-bg text-error-text",
  ambiguous: "bg-error-bg text-error-text",
  abandoned: "bg-error-bg text-error-text",
  pending: "bg-warning-bg text-warning-text",
  claimed: "bg-warning-bg text-warning-text",
};

function dt(value: string | null | undefined) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

export default function IntegrationsStitch() {
  const ws = useAppStore((s) => s.activeWorkspace);
  const workspaceId = ws?.id;
  const qc = useQueryClient();
  const connectionsQuery = useIntegrations();
  const supplierSync = useSyncSuppliers();
  const access = useAPActionAccess();
  const canManage = access.canManage && !access.isError;

  const [modal, setModal] = useState<null | "connect" | "attempt">(null);
  const [syncProvider, setSyncProvider] = useState<"" | "xero" | "quickbooks">("");
  const [syncState, setSyncState] = useState<"" | ErpSyncState>("");
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(null);
  const [disconnectId, setDisconnectId] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);

  // Tax-code mappings (existing approved configuration surface, preserved)
  const [provider, setProvider] = useState<"quickbooks" | "xero">("quickbooks");
  const [rate, setRate] = useState("0");
  const [sourceCode, setSourceCode] = useState("");
  const [externalId, setExternalId] = useState("");
  const [externalName, setExternalName] = useState("");
  const [busy, setBusy] = useState(false);

  const connections = useMemo(() => connectionsQuery.data ?? [], [connectionsQuery.data]);
  const mappingsQuery = useQuery({ queryKey: ["accounting-tax-mappings", workspaceId], queryFn: () => accountingTaxMappingsApi.list(), enabled: !!workspaceId });
  const mappings: AccountingTaxMapping[] = mappingsQuery.data ?? [];

  const syncHistory = useInfiniteQuery({
    queryKey: ["erp-sync-history", workspaceId, syncProvider, syncState],
    queryFn: ({ pageParam }) => erpSyncApi.list({ provider: syncProvider || undefined, state: syncState || undefined, limit: 25, cursor: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
    enabled: Boolean(workspaceId),
  });
  const syncAttempts = useMemo(
    () => Array.from(new Map((syncHistory.data?.pages.flatMap((p) => p.items) ?? []).map((a) => [a.attempt_id, a])).values()),
    [syncHistory.data],
  );
  // Escape closes the provider dialogs, matching the shared dialog behaviour.
  useEffect(() => {
    if (!modal) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setModal(null);
      setSelectedAttemptId(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [modal]);

  const selectedAttempt = syncAttempts.find((a) => a.attempt_id === selectedAttemptId) ?? null;
  const attemptDetail = useQuery({
    queryKey: ["erp-sync-attempt", workspaceId, selectedAttemptId],
    queryFn: () => erpSyncApi.get(selectedAttemptId!),
    enabled: Boolean(workspaceId && selectedAttemptId),
  });
  const docId = attemptDetail.data?.document_id ?? selectedAttempt?.document_id ?? null;
  const documentStatus = useQuery({
    queryKey: ["erp-sync-document", workspaceId, docId],
    queryFn: () => erpSyncApi.forDocument(docId!),
    enabled: Boolean(workspaceId && docId && modal === "attempt"),
  });

  const failed = syncAttempts.filter((a) => ["failed", "ambiguous", "abandoned"].includes(a.state));
  const running = syncAttempts.filter((a) => ["pending", "claimed"].includes(a.state));
  // One reading per known provider: a provider with no connection row is
  // "Not connected" rather than absent, and the states the connections
  // contract cannot report (expired / pending / failed) are named, not drawn.
  const providerReadings = useMemo(() => readConnections(connections), [connections]);
  const accountingConnections = connections.filter((c) => c.is_active);
  const supported = connections.filter((c) => ["quickbooks", "xero", "sage"].includes(c.provider));
  const importSummary = readSupplierImportSummary(supplierSync.data);

  async function disconnect(connection: IntegrationConnection) {
    setDisconnectId(connection.id);
    try {
      await integrationsApi.disconnect(connection.id);
      toast.success(`${PROVIDER_LABEL[connection.provider] ?? connection.provider} disconnected.`);
      await qc.invalidateQueries({ queryKey: ["integrations"] });
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      toast.error(status === 403 ? "Fresh MFA and the integrations permission are required to disconnect a provider." : getErrorMessage(err, "Could not disconnect the provider."));
    } finally {
      setDisconnectId(null);
    }
  }

  async function triggerSyncCycle() {
    if (!canManage || supplierSync.isPending) return;
    const targets = supported.filter((c) => c.is_active && (c.provider === "quickbooks" || c.provider === "xero" || c.provider === "sage"));
    if (!targets.length) {
      toast.error("Connect a supported accounting provider before triggering a sync cycle.");
      return;
    }
    for (const target of targets) {
      if (target.provider === "sage") {
        toast.error("Supplier import is unavailable until the Sage Contacts connector is verified.");
        continue;
      }
      try {
        await supplierSync.mutateAsync(target.provider as IntegrationProvider);
      } catch (err) {
        toast.error(getErrorMessage(err, `Supplier sync failed for ${PROVIDER_LABEL[target.provider]}.`));
      }
    }
    await syncHistory.refetch();
  }

  async function requestRetry(documentId: string) {
    if (!canManage || retrying) return;
    setRetrying(true);
    try {
      const result = await erpSyncApi.retry(documentId);
      toast.success(
        result.requested
          ? "Synchronization retry requested. The worker reconciles with the provider before creating any bill."
          : result.reason || "A retry was not requested; the current state does not allow one.",
      );
      await Promise.all([
        syncHistory.refetch(),
        documentStatus.refetch(),
        qc.invalidateQueries({ queryKey: ["erp-sync-attempt", workspaceId] }),
      ]);
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      toast.error(status === 409 ? "This invoice is already being synchronized. Wait for the attempt to finish." : getErrorMessage(err, "Could not request a synchronization retry."));
    } finally {
      setRetrying(false);
    }
  }

  async function saveMapping(e: React.FormEvent) {
    e.preventDefault();
    const parsed = Number(rate);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100 || !externalId.trim()) {
      toast.error("Enter a valid tax rate and external tax-code ID.");
      return;
    }
    setBusy(true);
    try {
      await accountingTaxMappingsApi.save({ provider, source_tax_rate: parsed, source_tax_code: sourceCode.trim() || null, external_tax_code_id: externalId.trim(), external_tax_code_name: externalName.trim() || null });
      toast.success("Tax mapping saved.");
      setExternalId("");
      setExternalName("");
      await qc.invalidateQueries({ queryKey: ["accounting-tax-mappings", workspaceId] });
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Could not save tax mapping. Check that the tax-mapping migration is applied."));
    } finally {
      setBusy(false);
    }
  }
  async function deactivateMapping(id: string) {
    try {
      await accountingTaxMappingsApi.deactivate(id);
      toast.success("Mapping deactivated.");
      await qc.invalidateQueries({ queryKey: ["accounting-tax-mappings", workspaceId] });
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Could not deactivate mapping."));
    }
  }

  return (
    <div className="sf-frame">
      {/* The shell already owns the page <main>; a second one would nest landmarks. */}
      <div className="relative bg-page-bg min-h-screen w-full px-space-lg py-space-lg">
        <div className="flex flex-col w-full">
          {/* Sync alert banner (Sync Error & Bill Recovery frame) */}
          {failed.length > 0 && (
            <div className="mb-space-md bg-error-bg border border-error/20 rounded-xl p-space-md flex flex-col md:flex-row md:items-center justify-between gap-space-md">
              <div className="flex items-start gap-3">
                <Icon name="report_problem" className="text-[24px] text-error-text" />
                <div>
                  <div className="font-title-sm text-title-sm text-error-text uppercase tracking-wider">Sync alert: export disruption</div>
                  <div className="font-body-md text-body-md text-on-surface mt-space-xs">{failed.length} synchronization attempt{failed.length === 1 ? "" : "s"} need recovery. Action is required before the next period close.</div>
                </div>
              </div>
              <button type="button" data-anchor="sync-error-open" onClick={() => { setSelectedAttemptId(failed[0].attempt_id); setModal("attempt"); }} className="h-9 px-3 rounded-lg bg-surface-white text-on-surface font-title-sm text-title-sm border border-border-subtle flex items-center gap-1"><Icon name="terminal" className="text-[16px]" /> Inspect Telemetry</button>
            </div>
          )}
          {/* In-progress banner (Sync In Progress & Live Logs frame) */}
          {running.length > 0 && (
            <div className="mb-space-md bg-surface-container-high border border-border-strong rounded-xl p-space-md flex flex-col md:flex-row md:items-center justify-between gap-space-md">
              <div className="flex items-start gap-3">
                <Icon name="sync" className="text-[24px] text-primary sf-pulse" />
                <div>
                  <div className="font-title-sm text-title-sm text-on-surface">ERP Synchronization In Progress</div>
                  <div className="font-body-md text-body-md text-text-secondary">{running.length} attempt{running.length === 1 ? "" : "s"} currently running · the server owns the worker state; no local progress is invented.</div>
                </div>
              </div>
              <button type="button" data-anchor="sync-logs-open" onClick={() => { setSelectedAttemptId(running[0].attempt_id); setModal("attempt"); }} className="h-9 px-3 rounded-lg bg-surface-white text-on-surface font-title-sm text-title-sm border border-border-subtle flex items-center gap-1"><Icon name="terminal" className="text-[16px]" /> View Live Logs ({running.length})</button>
            </div>
          )}

          {/* Breadcrumb + trust tags */}
          <div className="mb-space-lg">
            <div className="flex flex-wrap items-center justify-between gap-space-sm mb-space-sm">
              <nav className="flex items-center gap-1.5 text-text-secondary font-label-md text-label-md" aria-label="Breadcrumb">
                <span>Administration</span>
                <Icon name="chevron_right" className="text-[16px] text-outline" />
                <span>Settings</span>
                <Icon name="chevron_right" className="text-[16px] text-outline" />
                <span className="text-on-surface font-title-sm text-title-sm">Integrations &amp; ERP Sync</span>
              </nav>
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-success-bg text-success-text font-label-sm text-label-sm font-semibold border border-border-subtle">
                  <span className="w-2 h-2 rounded-full bg-success-text inline-block sf-pulse" />
                  {accountingConnections.length ? `${accountingConnections.length} provider${accountingConnections.length === 1 ? "" : "s"} connected` : "No provider connected"}
                </span>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-container-high text-on-surface-variant font-label-sm text-label-sm font-semibold">
                  <Icon name="verified" className="text-[14px]" /> OAuth 2.0 · credentials server-side
                </span>
              </div>
            </div>
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-space-md pt-1">
              <div className="max-w-3xl">
                <h1 className="font-headline-md text-headline-md text-on-surface tracking-tight">Accounting Integrations &amp; ERP Sync Hub</h1>
                <p className="mt-1 text-text-secondary font-body-md text-body-md leading-relaxed">
                  Manage enterprise general ledger connections, synchronization cycles, chart of accounts mappings, and ledger write-back attempts.
                </p>
              </div>
              <div className="flex items-center gap-space-sm shrink-0">
                <button type="button" onClick={() => void triggerSyncCycle()} disabled={!canManage || supplierSync.isPending} title={!canManage ? "Requires finance:manage" : undefined} className="h-11 px-4 rounded-lg bg-surface-white hover:bg-surface-container-low text-on-surface font-title-sm text-title-sm border border-border-subtle shadow-sm flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed">
                  <Icon name={supplierSync.isPending ? "progress_activity" : "sync"} className={`text-[19px] text-text-secondary ${supplierSync.isPending ? "sf-pulse" : ""}`} />
                  <span>{supplierSync.isPending ? "Syncing…" : "Trigger Sync Cycle"}</span>
                </button>
                <button type="button" data-anchor="connect-open" onClick={() => setModal("connect")} className="h-11 px-4 rounded-lg bg-primary hover:bg-secondary text-on-primary font-title-sm text-title-sm shadow-sm flex items-center gap-2">
                  <Icon name="add_link" className="text-[19px]" />
                  <span>+ Connect New Accounting System</span>
                </button>
              </div>
            </div>
          </div>

          {/* Telemetry KPI strip (derived from returned data) */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-space-md mb-space-lg">
            <div className="bg-surface-white rounded-xl p-space-md shadow-sm">
              <div className="flex items-center justify-between"><span className="font-label-sm text-label-sm text-text-secondary uppercase">Connected Ledgers</span><Icon name="hub" className="text-outline" /></div>
              <div className="mt-2 font-financial-amount-lg text-financial-amount-lg text-on-surface">{accountingConnections.length}</div>
              <span className="font-label-sm text-label-sm text-text-secondary mt-1">{connections.length} connection record{connections.length === 1 ? "" : "s"} returned</span>
            </div>
            <div className="bg-surface-white rounded-xl p-space-md shadow-sm">
              <div className="flex items-center justify-between"><span className="font-label-sm text-label-sm text-text-secondary uppercase">Sync Attempts Loaded</span><span className="px-2 py-0.5 rounded-full bg-surface-container-low text-text-secondary font-label-sm text-label-sm">{syncHistory.isLoading ? "…" : syncAttempts.length}</span></div>
              <div className="mt-2 font-financial-amount-lg text-financial-amount-lg text-on-surface">{syncAttempts.length}</div>
              <span className="font-label-sm text-label-sm text-text-secondary mt-1">{running.length} running · {failed.length} need recovery</span>
            </div>
            <div className="bg-surface-white rounded-xl p-space-md shadow-sm">
              <div className="flex items-center justify-between"><span className="font-label-sm text-label-sm text-text-secondary uppercase">Recovery Queue</span><span className={`px-2 py-0.5 rounded-full font-label-sm text-label-sm ${failed.length ? "bg-error-bg text-error-text" : "bg-success-bg text-success-text"}`}>{failed.length ? "Action required" : "Clear"}</span></div>
              <div className="mt-2 font-financial-amount-lg text-financial-amount-lg text-on-surface">{failed.length}</div>
              <span className="font-label-sm text-label-sm text-text-secondary mt-1">Retry is server-gated per invoice</span>
            </div>
            <div className="bg-surface-white rounded-xl p-space-md shadow-sm">
              <div className="flex items-center justify-between"><span className="font-label-sm text-label-sm text-text-secondary uppercase">Idempotency Audit</span><Icon name="shield" className="text-outline" /></div>
              <div className="mt-2 font-financial-amount-lg text-financial-amount-lg text-on-surface">{syncAttempts.filter((a) => a.state === "ambiguous").length} Ambiguous</div>
              <span className="font-label-sm text-label-sm text-text-secondary mt-1">Server reconciles before any duplicate bill</span>
            </div>
          </div>

          {/* Configured connectors */}
          <div className="mb-space-xl">
            <div className="flex items-center justify-between mb-space-sm">
              <h2 className="font-title-md text-title-md text-on-surface tracking-tight">Configured ERP &amp; Ledger Connectors</h2>
              <span className="font-label-sm text-label-sm text-text-secondary">{connections.length} connection{connections.length === 1 ? "" : "s"} in workspace</span>
            </div>
            {connectionsQuery.isLoading ? (
              <div className="bg-surface-white rounded-xl p-space-lg font-body-md text-body-md text-text-secondary">Loading integrations…</div>
            ) : connectionsQuery.isError ? (
              <div role="alert" className="bg-error-bg text-error-text rounded-xl p-space-md font-body-md text-body-md">Integration connections could not be loaded.</div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-space-md">
                {providerReadings.map((reading) => {
                  const c = connections.find((row) => row.provider === reading.provider) ?? null;
                  return (
                  <div key={reading.provider} className="bg-surface-white rounded-xl border border-border-subtle p-space-md shadow-sm flex flex-col justify-between">
                    <div>
                      <div className="flex items-start justify-between gap-2 mb-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-10 h-10 rounded-lg bg-surface-container-high text-primary flex items-center justify-center font-bold text-sm tracking-wide shrink-0">{reading.provider.slice(0, 2).toUpperCase()}</div>
                          <div>
                            <h3 className="font-title-sm text-title-sm text-on-surface leading-tight">{PROVIDER_LABEL[reading.provider] ?? reading.provider}</h3>
                            <span className="font-label-sm text-label-sm text-text-secondary">{reading.accountName ?? (reading.connectionId ? "Connected account" : "No connection record")}</span>
                          </div>
                        </div>
                        <span data-connection-state={reading.state} className={`px-2 py-0.5 rounded-full font-label-sm text-label-sm font-semibold ${reading.state === "connected" ? "bg-success-bg text-success-text" : "bg-surface-container-low text-text-secondary"}`}>{reading.stateLabel}</span>
                      </div>
                      {!c ? (
                        <p className="font-body-sm text-body-sm text-text-secondary">No connection is recorded for this workspace. Nothing is synchronised until a connection is authorised.</p>
                      ) : reading.state === "unavailable" ? (
                        <p role="status" className="font-body-sm text-body-sm text-warning-text bg-warning-bg rounded-lg px-2 py-1.5">The service returned a connection record whose state could not be classified.</p>
                      ) : reading.provider === "sage" ? (
                        <p role="status" className="font-body-sm text-body-sm text-warning-text bg-warning-bg rounded-lg px-2 py-1.5">Supplier import is unavailable until the Sage Contacts connector is verified.</p>
                      ) : (
                        <button type="button" onClick={() => supplierSync.mutate(reading.provider as IntegrationProvider)} disabled={supplierSync.isPending || !canManage || reading.state !== "connected"} title={reading.state !== "connected" ? "A supplier import needs an active connection." : undefined} className="h-9 px-3 rounded-lg bg-surface-container-low text-on-surface font-title-sm text-title-sm flex items-center gap-2 disabled:opacity-50"><Icon name="sync" className="text-[16px]" /> {supplierSync.isPending && supplierSync.variables === reading.provider ? "Importing suppliers…" : "Import suppliers"}</button>
                      )}
                      {reading.state === "connected" && (
                        <p className="mt-2 font-label-sm text-label-sm text-text-secondary">{unsupportedStateNote("expired")} No synchronization is reported from this screen.</p>
                      )}
                    </div>
                    <div className="mt-3 pt-3 border-t border-border-subtle flex items-center justify-between gap-2">
                      <span className="font-label-sm text-label-sm text-text-secondary">Disconnect requires fresh MFA</span>
                      <button type="button" data-anchor="disconnect" onClick={() => c && void disconnect(c)} disabled={!c || disconnectId === c.id || !canManage} className="h-8 px-2.5 rounded-lg bg-error-bg text-error-text font-label-md text-label-md disabled:opacity-50">{c && disconnectId === c.id ? "Disconnecting…" : "Disconnect"}</button>
                    </div>
                  </div>
                  );
                })}
                {accountingConnections.length === 0 && (
                  <div className="md:col-span-3 bg-surface-white rounded-xl border border-dashed border-border-subtle p-space-lg text-center">
                    <Icon name="add_link" className="text-[28px] text-text-secondary" />
                    <h3 className="mt-2 font-title-md text-title-md text-on-surface">No accounting system connected</h3>
                    <p className="mt-1 font-body-md text-body-md text-text-secondary">The manual AP workflow still works. Connect QuickBooks Online or Xero to sync approved bills.</p>
                    <button type="button" onClick={() => setModal("connect")} className="mt-3 h-10 px-4 rounded-lg bg-primary-container text-on-primary font-title-sm text-title-sm">Connect Accounting System</button>
                  </div>
                )}
              </div>
            )}
            {importSummary && (
              <div role="status" className="mt-space-sm bg-surface-white rounded-xl p-space-md font-body-sm text-body-sm text-text-secondary">
                <strong className="text-on-surface">Last supplier import:</strong> {new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(importSummary.completedAt))} · {importSummary.counts.total} read · {importSummary.counts.imported} added · {importSummary.counts.updated} updated · {importSummary.counts.skipped} skipped · {importSummary.counts.failed} failed.
                {importSummary.errors.length > 0 && <ul className="mt-1 text-error-text">{importSummary.errors.map((e, i) => <li key={`${e.external_id || e.resource}-${i}`}>{e.resource}{e.external_id ? ` ${e.external_id}` : ""}: {e.error}</li>)}</ul>}
              </div>
            )}
          </div>

          {/* Sync Telemetry Ledger */}
          <div className="bg-surface-white rounded-xl shadow-sm overflow-hidden mb-space-xl">
            <div className="p-space-md flex flex-wrap items-center justify-between gap-space-sm border-b border-border-subtle">
              <div>
                <h2 className="font-headline-sm text-headline-sm text-on-surface tracking-tight">Sync Telemetry Ledger</h2>
                <p className="font-body-sm text-body-sm text-text-secondary">Transactional ERP sync attempts and recovery boundaries across active entities.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="h-9 px-2 rounded-lg bg-surface-container-low font-body-sm text-body-sm text-text-secondary flex items-center gap-2">Provider
                  <select value={syncProvider} onChange={(e) => setSyncProvider(e.target.value as typeof syncProvider)} className="bg-transparent text-on-surface outline-none">
                    <option value="">All</option><option value="xero">Xero</option><option value="quickbooks">QuickBooks</option>
                  </select>
                </label>
                <label className="h-9 px-2 rounded-lg bg-surface-container-low font-body-sm text-body-sm text-text-secondary flex items-center gap-2">Status
                  <select value={syncState} onChange={(e) => setSyncState(e.target.value as typeof syncState)} className="bg-transparent text-on-surface outline-none">
                    <option value="">All</option>{(["pending", "claimed", "succeeded", "failed", "ambiguous", "abandoned"] as const).map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </label>
                <button type="button" onClick={() => void syncHistory.refetch()} className="h-9 px-3 rounded-lg bg-surface-container-low text-on-surface font-title-sm text-title-sm flex items-center gap-1"><Icon name="restart_alt" className="text-[16px]" /> Refresh</button>
              </div>
            </div>
            {syncHistory.isLoading ? (
              <p role="status" className="p-space-lg font-body-md text-body-md text-text-secondary">Loading synchronization history…</p>
            ) : syncHistory.isError ? (
              <div role="alert" className="p-space-lg">
                <p className="font-body-md text-body-md text-error-text">{(syncHistory.error as { response?: { status?: number } })?.response?.status === 403 ? "You don’t have permission to view synchronization history." : getErrorMessage(syncHistory.error, "Synchronization history is unavailable.")}</p>
                <button type="button" onClick={() => void syncHistory.refetch()} className="mt-2 h-9 px-3 rounded-lg bg-surface-container-low text-on-surface font-title-sm text-title-sm">Try again</button>
              </div>
            ) : syncAttempts.length === 0 ? (
              <p role="status" className="p-space-lg font-body-md text-body-md text-text-secondary">No synchronization attempts match these filters.</p>
            ) : (
              <div className="overflow-x-auto sf-scroll-hide">
                <table className="w-full text-left border-collapse min-w-[920px]">
                  <thead>
                    <tr className="bg-surface-container-low h-10 text-text-secondary font-label-sm text-label-sm uppercase tracking-wider">
                      <th className="px-3 py-2">Attempt</th><th className="px-3 py-2">Provider</th><th className="px-3 py-2">Document</th><th className="px-3 py-2">External bill</th><th className="px-3 py-2">State</th><th className="px-3 py-2">Last update</th><th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container">
                    {syncAttempts.map((a) => (
                      <tr key={a.attempt_id} className="bg-surface-white hover:bg-surface-container-low">
                        <td className="px-3 py-3"><div className="font-title-sm text-title-sm text-on-surface">#{a.attempt_number}</div><div className="font-body-sm text-body-sm font-mono text-text-secondary">{a.attempt_id.slice(0, 8)}</div></td>
                        <td className="px-3 py-3 font-body-md text-body-md text-on-surface">{PROVIDER_LABEL[a.provider] ?? a.provider}</td>
                        <td className="px-3 py-3 font-body-sm text-body-sm font-mono text-on-surface">{a.document_id.slice(0, 8)}…</td>
                        <td className="px-3 py-3 font-body-sm text-body-sm font-mono text-text-secondary">{a.external_bill_id || "—"}</td>
                        <td className="px-3 py-3"><span className={`px-2.5 py-1 rounded-full font-label-sm text-label-sm ${STATE_TONE[a.state]}`}>{a.state}</span></td>
                        <td className="px-3 py-3 font-body-sm text-body-sm text-text-secondary">{dt(a.finished_at || a.started_at || a.created_at)}</td>
                        <td className="px-3 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button type="button" onClick={() => { setSelectedAttemptId(a.attempt_id); setModal("attempt"); }} className="h-8 px-2.5 rounded-lg bg-surface-container-low text-on-surface font-body-sm text-body-sm flex items-center gap-1"><Icon name="list_alt" className="text-[16px]" /> Logs</button>
                            {["failed", "ambiguous", "abandoned"].includes(a.state) && (
                              <button type="button" onClick={() => { setSelectedAttemptId(a.attempt_id); setModal("attempt"); }} className="h-8 px-2.5 rounded-lg bg-error-bg text-error-text font-body-sm text-body-sm flex items-center gap-1"><Icon name="replay" className="text-[16px]" /> Recover</button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="p-space-md bg-surface-container-low flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-body-sm text-body-sm text-text-secondary"><Icon name="verified_user" className="text-[18px]" /> Ledger writes are protected by server-side idempotency checks. A retry request never creates a duplicate bill.</span>
              {syncHistory.hasNextPage && <button type="button" className="h-9 px-3 rounded-lg bg-surface-white border border-border-subtle text-on-surface font-title-sm text-title-sm" disabled={syncHistory.isFetchingNextPage} onClick={() => void syncHistory.fetchNextPage()}>{syncHistory.isFetchingNextPage ? "Loading…" : "Load more"}</button>}
            </div>
          </div>

          {/* Architecture boundary */}
          <div className="bg-surface-container-low rounded-xl p-space-md flex items-start gap-3 mb-space-xl">
            <Icon name="gavel" className="text-[22px] text-text-secondary shrink-0" />
            <div>
              <div className="font-title-sm text-title-sm text-on-surface">Architecture Boundary &amp; GL Separation of Concerns</div>
              <p className="mt-1 font-body-sm text-body-sm text-text-secondary leading-relaxed">
                InvoiAI creates staging entries and synchronized accounting bills inside authorized ERP ledgers. InvoiAI does not perform general ledger reconciliation, treasury settlement, or direct bank balance adjustments. Provider choice is limited to the connectors this release actually supports.
              </p>
            </div>
          </div>

          {/* Tax-code mappings (preserved) */}
          <section className="bg-surface-white rounded-xl shadow-sm p-space-lg" aria-labelledby="tax-mappings-title">
            <h2 id="tax-mappings-title" className="font-headline-sm text-headline-sm text-on-surface">Tax-code mappings</h2>
            <p className="mt-1 font-body-sm text-body-sm text-text-secondary max-w-3xl">Map the invoice tax rate/code to the corresponding tax code in each accounting provider. Use the external ID from your provider. Apply the database migration before saving.</p>
            <form onSubmit={saveMapping} className="mt-space-md grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
              <label className="flex flex-col gap-1 font-body-sm text-body-sm text-text-secondary">Provider
                <select className="h-10 px-2 rounded-lg bg-surface-container-low font-body-md text-body-md text-on-surface" value={provider} onChange={(e) => setProvider(e.target.value as "quickbooks" | "xero")}><option value="quickbooks">QuickBooks</option><option value="xero">Xero</option></select>
              </label>
              <label className="flex flex-col gap-1 font-body-sm text-body-sm text-text-secondary">Source tax rate (%)
                <input className="h-10 px-2 rounded-lg bg-surface-container-low font-body-md text-body-md text-on-surface" type="number" min="0" max="100" step="0.0001" value={rate} onChange={(e) => setRate(e.target.value)} required />
              </label>
              <label className="flex flex-col gap-1 font-body-sm text-body-sm text-text-secondary">Source tax code (optional)
                <input className="h-10 px-2 rounded-lg bg-surface-container-low font-body-md text-body-md text-on-surface" value={sourceCode} onChange={(e) => setSourceCode(e.target.value)} placeholder="e.g. VAT-7.5" />
              </label>
              <label className="flex flex-col gap-1 font-body-sm text-body-sm text-text-secondary">Provider tax-code ID
                <input className="h-10 px-2 rounded-lg bg-surface-container-low font-body-md text-body-md text-on-surface" value={externalId} onChange={(e) => setExternalId(e.target.value)} required placeholder="External ID" />
              </label>
              <label className="flex flex-col gap-1 font-body-sm text-body-sm text-text-secondary">Provider tax-code name
                <input className="h-10 px-2 rounded-lg bg-surface-container-low font-body-md text-body-md text-on-surface" value={externalName} onChange={(e) => setExternalName(e.target.value)} placeholder="e.g. Standard VAT" />
              </label>
              <div className="md:col-span-5"><button className="h-10 px-4 rounded-lg bg-primary-container text-on-primary font-title-sm text-title-sm disabled:opacity-50" type="submit" disabled={busy}>{busy ? "Saving…" : "Save mapping"}</button></div>
            </form>
            <div className="mt-space-md overflow-x-auto sf-scroll-hide">
              <table className="w-full text-left border-collapse">
                <thead><tr className="bg-surface-container-low h-10 text-text-secondary font-label-sm text-label-sm uppercase tracking-wider"><th className="px-3 py-2">Provider</th><th className="px-3 py-2">Source rate</th><th className="px-3 py-2">Source code</th><th className="px-3 py-2">External tax code</th><th className="px-3 py-2">Status</th><th className="px-3 py-2" /></tr></thead>
                <tbody className="divide-y divide-surface-container">
                  {mappings.map((m) => (
                    <tr key={m.id} className="font-body-sm text-body-sm text-on-surface"><td className="px-3 py-2">{m.provider}</td><td className="px-3 py-2">{m.source_tax_rate}%</td><td className="px-3 py-2">{m.source_tax_code || "—"}</td><td className="px-3 py-2">{m.external_tax_code_name || m.external_tax_code_id}</td><td className="px-3 py-2">{m.is_active ? "Active" : "Inactive"}</td><td className="px-3 py-2 text-right">{m.is_active && <button type="button" className="h-8 px-2.5 rounded-lg bg-surface-container-low text-text-secondary font-body-sm text-body-sm" onClick={() => void deactivateMapping(m.id)}>Deactivate</button>}</td></tr>
                  ))}
                  {!mappings.length && <tr><td colSpan={6} className="px-3 py-6 text-center font-body-sm text-body-sm text-text-secondary">No tax mappings loaded yet. If you have existing mappings, check that the migration is applied and reload.</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="mt-space-md font-body-sm text-body-sm text-text-secondary">Safety note: this configuration screen does not itself prove that a provider will accept a tax code or calculate the expected total. Verify both providers in their sandbox before using taxable bills in production.</p>
          </section>
        </div>
      </div>

      {/* Connect Provider modal (Connect Provider Modal frame) */}
      {modal === "connect" && (
        <div ref={(el) => el?.focus()} tabIndex={-1} className="fixed inset-0 top-16 left-64 bg-on-background/40 backdrop-blur-[2px] z-50 flex items-center justify-center p-space-lg overflow-y-auto outline-none" role="dialog" aria-modal="true" aria-label="Connect Accounting & ERP Provider">
          <div className="w-full max-w-4xl bg-surface-white rounded-xl shadow-[0_22px_48px_rgba(16,21,45,0.18)] flex flex-col my-auto overflow-hidden">
            <div className="p-space-lg bg-surface-white flex flex-col gap-2 relative">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-lg bg-secondary-fixed flex items-center justify-center text-on-secondary-fixed shadow-sm"><Icon name="hub" className="text-[24px]" /></div>
                  <div>
                    <div className="font-label-sm text-label-sm uppercase tracking-wider text-text-secondary">Administration · Integrations</div>
                    <h2 className="font-headline-sm text-headline-sm text-on-surface">Connect Accounting &amp; ERP Provider</h2>
                  </div>
                </div>
                <button type="button" aria-label="Close dialog" onClick={() => setModal(null)} className="w-10 h-10 rounded-lg flex items-center justify-center text-text-secondary hover:bg-surface-container-low"><Icon name="close" /></button>
              </div>
              <p className="font-body-sm text-body-sm text-text-secondary">Establish real-time bidirectional sync for Chart of Accounts, Vendors and bill write-backs. Only providers with an approved backend connector can be authorized.</p>
            </div>
            <div className="px-space-lg pb-space-sm flex flex-wrap items-center gap-2 font-body-sm text-body-sm text-text-secondary">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-container-low"><Icon name="verified_user" className="text-[16px]" /> OAuth 2.0 · fresh MFA required</span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-success-bg text-success-text"><Icon name="lock" className="text-[16px]" /> Credentials stay server-side</span>
            </div>
            <div className="p-space-lg grid grid-cols-1 md:grid-cols-2 gap-space-md">
              <article className="border border-border-subtle rounded-xl p-space-md flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2"><div className="w-9 h-9 rounded-lg bg-surface-container-high flex items-center justify-center font-title-sm text-primary">QB</div><div><h3 className="font-title-sm text-title-sm text-on-surface">Connect QuickBooks Online</h3><span className="font-label-sm text-label-sm text-text-secondary">Intuit Developer Services</span></div></div>
                  <span className="px-2 py-0.5 rounded-full bg-success-bg text-success-text font-label-sm text-label-sm">Available</span>
                </div>
                <p className="font-body-sm text-body-sm text-text-secondary">Automated OAuth 2.0 handshake with Intuit. Real-time chart of accounts seed, vendor master sync and idempotency-checked bill creation.</p>
                <button type="button" disabled={!canManage} title={canManage ? undefined : "Requires finance:manage in this workspace."} onClick={() => { window.location.assign("/api/bff/integrations/quickbooks/connect"); }} className="sf-focus h-10 px-3 rounded-lg bg-primary-container text-on-primary font-title-sm text-title-sm flex items-center justify-center gap-2 mt-auto disabled:opacity-50 disabled:cursor-not-allowed">Initiate Intuit OAuth <Icon name="arrow_forward" className="text-[18px]" /></button>
                <span className="font-label-sm text-label-sm text-text-secondary text-center">Redirects to Intuit. The server enforces fresh MFA and integrations permission.</span>
              </article>
              <article className="border border-border-subtle rounded-xl p-space-md flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2"><div className="w-9 h-9 rounded-lg bg-surface-container-high flex items-center justify-center font-title-sm text-primary">XR</div><div><h3 className="font-title-sm text-title-sm text-on-surface">Connect Xero Business</h3><span className="font-label-sm text-label-sm text-text-secondary">Direct REST v2</span></div></div>
                  <span className="px-2 py-0.5 rounded-full bg-success-bg text-success-text font-label-sm text-label-sm">Available</span>
                </div>
                <p className="font-body-sm text-body-sm text-text-secondary">Multi-currency and tracking categories pre-configured. Approved bills post to the selected Xero tenant with idempotency protection.</p>
                <button type="button" disabled={!canManage} title={canManage ? undefined : "Requires finance:manage in this workspace."} onClick={() => { window.location.assign("/api/bff/integrations/xero/connect"); }} className="sf-focus h-10 px-3 rounded-lg bg-primary-container text-on-primary font-title-sm text-title-sm flex items-center justify-center gap-2 mt-auto disabled:opacity-50 disabled:cursor-not-allowed">Authorize via Xero <Icon name="arrow_forward" className="text-[18px]" /></button>
                <span className="font-label-sm text-label-sm text-text-secondary text-center">Redirects to Xero. The server enforces fresh MFA and integrations permission.</span>
              </article>
              {[
                ["Sage Accounting", "Sage Accounting API 3.1", "Sage connector is in the approved MVP scope, but the connection flow is not enabled in this build. Do not present an unverified edition as AP-compatible."],
                ["Oracle NetSuite", "SuiteTalk REST", "Not supported in this release."],
                ["SAP S/4HANA", "OData / BAPI", "Not supported in this release."],
              ].map(([name, sub, note]) => (
                <article key={name} className="border border-dashed border-border-subtle rounded-xl p-space-md flex flex-col gap-1 opacity-70">
                  <div className="flex items-center justify-between"><h3 className="font-title-sm text-title-sm text-on-surface">{name}</h3><span className="px-2 py-0.5 rounded-full bg-warning-bg text-warning-text font-label-sm text-label-sm">Not available</span></div>
                  <span className="font-label-sm text-label-sm text-text-secondary">{sub}</span>
                  <p className="font-body-sm text-body-sm text-text-secondary">{note}</p>
                  <button type="button" disabled className="h-10 px-3 rounded-lg bg-surface-container-low text-text-secondary font-title-sm text-title-sm mt-2 cursor-not-allowed">Not enabled in this release</button>
                </article>
              ))}
            </div>
            <div className="p-space-lg bg-surface-container-low border-t border-border-subtle font-body-sm text-body-sm text-text-secondary flex items-start gap-2">
              <Icon name="verified" className="text-[18px] shrink-0" />
              InvoiAI requests read-only Chart of Accounts, read/write Vendors, PO lines and AP Bills. Bank instructions, payroll records and direct outbound wire execution remain out of scope. Tokens are encrypted server-side.
            </div>
            <div className="p-space-md flex justify-end"><button type="button" onClick={() => setModal(null)} className="h-10 px-4 rounded-lg text-text-secondary hover:bg-surface-container-low font-title-sm text-title-sm">Cancel</button></div>
          </div>
        </div>
      )}

      {/* Sync attempt / recovery modal (Sync Error & Bill Recovery / Sync In Progress & Live Logs) */}
      {modal === "attempt" && (
        <div ref={(el) => el?.focus()} tabIndex={-1} className="fixed inset-0 top-16 left-64 bg-on-background/40 backdrop-blur-[2px] z-50 flex items-center justify-center p-space-lg overflow-y-auto outline-none" role="dialog" aria-modal="true" aria-label="Provider Sync & Idempotent Recovery">
          <div className="w-full max-w-3xl bg-surface-white rounded-xl shadow-[0_22px_48px_rgba(16,21,45,0.18)] my-auto overflow-hidden">
            <div className="p-space-lg flex items-start justify-between gap-4 border-b border-border-subtle">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-lg bg-error-bg flex items-center justify-center text-error-text"><Icon name={running.length ? "sync" : "report_problem"} className={`text-[24px] ${running.length ? "sf-pulse" : ""}`} /></div>
                <div>
                  <h2 className="font-headline-sm text-headline-sm text-on-surface">{failed.length ? "Provider Sync & Idempotent Recovery" : "Synchronization Attempt & Live Logs"}</h2>
                  <p className="font-body-sm text-body-sm text-text-secondary">The server is the source of truth for attempt state and retry eligibility.</p>
                </div>
              </div>
              <button type="button" aria-label="Close dialog" onClick={() => { setModal(null); setSelectedAttemptId(null); }} className="w-10 h-10 rounded-lg flex items-center justify-center text-text-secondary hover:bg-surface-container-low"><Icon name="close" /></button>
            </div>
            <div className="p-space-lg flex flex-col gap-space-md max-h-[70vh] overflow-y-auto">
              {syncAttempts.length === 0 && <p className="font-body-md text-body-md text-text-secondary">No synchronization attempts are loaded.</p>}
              {syncAttempts.slice(0, 12).map((a) => {
                const active = a.attempt_id === selectedAttemptId;
                return (
                  <div key={a.attempt_id} className={`rounded-xl border p-space-md ${active ? "border-primary-container bg-surface-container-low" : "border-border-subtle bg-surface-white"}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`px-2.5 py-1 rounded-full font-label-sm text-label-sm ${STATE_TONE[a.state]}`}>{a.state}</span>
                        <span className="font-title-sm text-title-sm text-on-surface">{PROVIDER_LABEL[a.provider] ?? a.provider} · attempt {a.attempt_number}</span>
                      </div>
                      <button type="button" onClick={() => setSelectedAttemptId(a.attempt_id)} className="h-8 px-2.5 rounded-lg bg-surface-container-low text-on-surface font-body-sm text-body-sm">{active ? "Selected" : "Inspect"}</button>
                    </div>
                    <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-1 font-body-sm text-body-sm text-text-secondary">
                      <span>Document: <span className="font-mono text-on-surface">{a.document_id}</span></span>
                      <span>Correlation: <span className="font-mono text-on-surface">{a.correlation_id || "—"}</span></span>
                      <span>Started: {dt(a.started_at)}</span>
                      <span>Finished: {dt(a.finished_at)}</span>
                      <span>Error code: <span className="font-mono text-on-surface">{a.error_code || "—"}</span></span>
                      <span>Next attempt: {dt(a.next_attempt_at)}</span>
                    </div>
                    {a.message && <p role={active ? "alert" : undefined} className="mt-2 font-body-sm text-body-sm text-on-surface bg-surface-container-low rounded-lg px-3 py-2">{a.message}</p>}
                    {!a.retryable && a.retry_blocked_reason && (
                      <p className="mt-2 font-body-sm text-body-sm text-warning-text">Retry blocked: {a.retry_blocked_reason}</p>
                    )}
                    {active && (
                      <div className="mt-3 pt-3 border-t border-border-subtle flex flex-wrap items-center justify-between gap-2">
                        <div className="font-body-sm text-body-sm text-text-secondary">
                          Invoice sync state:{" "}
                          {documentStatus.isLoading ? "Loading…" : documentStatus.isError ? getErrorMessage(documentStatus.error, "Unavailable.") : documentStatus.data ? (
                            <span className="text-on-surface">{documentStatus.data.latest_state} · {documentStatus.data.attempt_count} attempt{documentStatus.data.attempt_count === 1 ? "" : "s"} · invoice {documentStatus.data.invoice_status}{documentStatus.data.reconciliation_required ? " · reconciliation required" : ""}</span>
                          ) : "—"}
                        </div>
                        <div className="flex items-center gap-2">
                          <button type="button" disabled={!canManage || retrying || !a.retryable} title={!canManage ? "Requires finance:manage" : !a.retryable ? a.retry_blocked_reason || "This attempt is not retryable." : undefined} onClick={() => void requestRetry(a.document_id)} className="h-9 px-3 rounded-lg bg-primary-container text-on-primary font-title-sm text-title-sm disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1"><Icon name="replay" className="text-[16px]" /> {retrying && active ? "Requesting…" : "Request retry"}</button>
                          <Link href={`/dashboard/document/${encodeURIComponent(a.document_id)}/ap-processing?returnTo=/integrations&returnLabel=Integrations`} className="h-9 px-3 rounded-lg bg-surface-container-low text-on-surface font-title-sm text-title-sm flex items-center gap-1"><Icon name="open_in_new" className="text-[16px]" /> Open invoice</Link>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              {attemptDetail.isLoading && <p role="status" className="font-body-sm text-body-sm text-text-secondary">Loading attempt detail…</p>}
              {attemptDetail.isError && <p role="alert" className="font-body-sm text-body-sm text-error-text">{getErrorMessage(attemptDetail.error, "Attempt details are unavailable.")}</p>}
            </div>
            <div className="p-space-md bg-surface-container-low border-t border-border-subtle flex flex-wrap items-center justify-between gap-2 font-body-sm text-body-sm text-text-secondary">
              <span className="flex items-center gap-2"><Icon name="verified_user" className="text-[18px]" /> One retry request per invoice · no duplicate bill is created.</span>
              <button type="button" onClick={() => { setModal(null); setSelectedAttemptId(null); }} className="h-9 px-3 rounded-lg bg-surface-white border border-border-subtle text-on-surface font-title-sm text-title-sm">Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
