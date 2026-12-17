"use client";
import { useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { useIntegrations, useSyncChartOfAccounts, useSyncSuppliers } from "@/hooks/useAP";
import { accountingTaxMappingsApi, integrationsApi, type AccountingTaxMapping, type IntegrationProvider } from "@/api/ap";
import { ArrowRight, CheckCircle2, PlugZap, RefreshCw, Trash2, UsersRound } from "lucide-react";
import Link from "next/link";
import toast from "react-hot-toast";
import { getErrorMessage } from "@/api/client";
import { useAppStore } from "@/store/useAppStore";
import { readSupplierImportSummary } from "@/lib/supplierSync";
import { erpSyncApi, type ErpSyncState } from "@/api/ap";
import { useAPActionAccess } from "@/hooks/useAP";

export default function IntegrationsPage() {
  const q = useIntegrations(); const sync = useSyncChartOfAccounts(); const supplierSync = useSyncSuppliers();
  const queryClient = useQueryClient();
  const workspaceId = useAppStore((state) => state.activeWorkspace?.id);
  const qb = q.data?.find((connection) => connection.provider.toLowerCase() === "quickbooks");
  const activeAccountingConnections = (q.data ?? []).filter((connection) => connection.is_active && ["quickbooks", "xero", "sage"].includes(connection.provider));
  const mappingsQuery = useQuery({ queryKey: ["accounting-tax-mappings", workspaceId], queryFn: () => accountingTaxMappingsApi.list(), enabled: !!workspaceId });
  const mappings: AccountingTaxMapping[] = mappingsQuery.data ?? [];
  const [provider, setProvider] = useState<"quickbooks" | "xero">("quickbooks");
  const [rate, setRate] = useState("0"); const [sourceCode, setSourceCode] = useState("");
  const [externalId, setExternalId] = useState(""); const [externalName, setExternalName] = useState("");
  const [busy, setBusy] = useState(false);
  const [syncProvider, setSyncProvider] = useState<"" | "xero" | "quickbooks">("");
  const [syncState, setSyncState] = useState<"" | ErpSyncState>("");
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(null);
  const syncAttempt = useQuery({
    queryKey: ["erp-sync-attempt", workspaceId, selectedAttemptId],
    queryFn: () => erpSyncApi.get(selectedAttemptId!),
    enabled: Boolean(workspaceId && selectedAttemptId),
  });
  const access = useAPActionAccess();
  const syncDocumentId = syncAttempt.data?.document_id ?? null;
  const syncDocumentStatus = useQuery({
    queryKey: ["erp-sync-document", workspaceId, syncDocumentId],
    queryFn: () => erpSyncApi.forDocument(syncDocumentId!),
    enabled: Boolean(workspaceId && syncDocumentId),
  });
  const [retrying, setRetrying] = useState(false);
  async function requestRetry(documentId: string) {
    if (!access.canManage || retrying) return;
    setRetrying(true);
    try {
      const result = await erpSyncApi.retry(documentId);
      toast.success(result.requested ? "Synchronization retry requested. The worker reconciles with the provider before creating any bill." : result.reason || "A retry was not requested; the current state does not allow one.");
      await Promise.all([
        syncHistory.refetch(),
        syncDocumentStatus.refetch(),
        queryClient.invalidateQueries({ queryKey: ["erp-sync-attempt", workspaceId] }),
      ]);
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      toast.error(status === 409 ? "This invoice is already being synchronized. Wait for the attempt to finish." : getErrorMessage(err, "Could not request a synchronization retry."));
    } finally {
      setRetrying(false);
    }
  }
  const syncHistory = useInfiniteQuery({
    queryKey: ["erp-sync-history", workspaceId, syncProvider, syncState],
    queryFn: ({ pageParam }) => erpSyncApi.list({ provider: syncProvider || undefined, state: syncState || undefined, limit: 25, cursor: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
    enabled: Boolean(workspaceId),
  });
  const syncAttempts = Array.from(new Map((syncHistory.data?.pages.flatMap((page) => page.items) ?? []).map((attempt) => [attempt.attempt_id, attempt])).values());
  const reloadMappings = () => queryClient.invalidateQueries({ queryKey: ["accounting-tax-mappings", workspaceId] });
  async function saveMapping(e: React.FormEvent) {
    e.preventDefault(); const parsed = Number(rate);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100 || !externalId.trim()) { toast.error("Enter a valid tax rate and external tax-code ID."); return; }
    setBusy(true); try { await accountingTaxMappingsApi.save({ provider, source_tax_rate: parsed, source_tax_code: sourceCode.trim() || null, external_tax_code_id: externalId.trim(), external_tax_code_name: externalName.trim() || null }); toast.success("Tax mapping saved."); setExternalId(""); setExternalName(""); await reloadMappings(); } catch (err: unknown) { toast.error(getErrorMessage(err, "Could not save tax mapping. Check that the tax-mapping migration is applied.")); } finally { setBusy(false); }
  }
  async function deactivate(id: string) { try { await accountingTaxMappingsApi.deactivate(id); toast.success("Mapping deactivated."); await reloadMappings(); } catch (err: unknown) { toast.error(getErrorMessage(err, "Could not deactivate mapping.")); } }
  return <DashboardLayout><div className="page-head"><div><div className="eyebrow">Connections</div><h1 className="page-title">Integrations</h1><p className="page-subtitle">Connect accounting systems and configure provider-specific tax mappings. Credentials remain on the backend.</p></div></div>
    <div className="integration-grid"><div className="panel integration-card"><div className="integration-icon"><PlugZap/></div><div><div className="eyebrow">Accounting</div><h2>QuickBooks</h2><p>{qb ? "Connected and available for sync." : "Connect QuickBooks to import your Chart of Accounts and send approved bills."}</p></div><div className="integration-actions">{qb ? <><span className="connected"><CheckCircle2 size={15}/> Connected</span><button className="btn-secondary" onClick={() => sync.mutate()} disabled={sync.isPending}>{sync.isPending ? <RefreshCw className="spin" size={15}/> : <RefreshCw size={15}/>} Sync accounts</button><Link href="/dashboard/ap" className="text-link">Open AP <ArrowRight size={14}/></Link></> : <a className="btn-primary" href={integrationsApi.connectQuickBooks()}>Connect QuickBooks <ArrowRight size={15}/></a>}</div></div></div>
    <section className="panel" style={{ marginTop: 24, padding: 24 }} aria-labelledby="supplier-import-title">
      <div className="eyebrow">Accounts payable</div><h2 id="supplier-import-title">Supplier import</h2>
      <p className="page-subtitle">Import supplier contacts from the selected accounting connection. InvoiAI only links local records; it does not create suppliers in your accounting system.</p>
      {!activeAccountingConnections.length ? <p role="status" style={{ marginTop: 16 }}>No active accounting connection. You can still create and manage suppliers in InvoiAI.</p> : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))", gap: 16, marginTop: 16 }}>
          {activeAccountingConnections.map((connection) => {
            const summary = readSupplierImportSummary(connection.metadata);
            const label = connection.provider === "quickbooks" ? "QuickBooks Online" : connection.provider === "xero" ? "Xero" : "Sage Accounting";
            return <article key={connection.id} className="integration-card" style={{ alignItems: "flex-start" }}>
              <div className="integration-icon"><UsersRound aria-hidden="true" /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="eyebrow">{label}</div><h3>{connection.account_name || "Connected account"}</h3>
                {connection.provider === "sage" ? <p role="status">Supplier import is unavailable until the Sage Contacts connector is verified.</p> : <button className="btn-secondary" style={{ minHeight: 44, marginTop: 8 }} onClick={() => supplierSync.mutate(connection.provider as IntegrationProvider)} disabled={supplierSync.isPending}>
                  {supplierSync.isPending && supplierSync.variables === connection.provider ? <RefreshCw className="spin" size={15} aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />}
                  {supplierSync.isPending && supplierSync.variables === connection.provider ? "Importing suppliers…" : "Import suppliers"}
                </button>}
                {summary ? <div aria-live="polite" style={{ marginTop: 16 }}>
                  <p><strong>Last import:</strong> {new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(summary.completedAt))}</p>
                  <p>{summary.counts.total} read · {summary.counts.imported} added · {summary.counts.updated} updated · {summary.counts.skipped} skipped · {summary.counts.failed} failed</p>
                  {summary.errors.length ? <div role="alert" style={{ marginTop: 8 }}><strong>Supplier import errors</strong><ul>{summary.errors.map((error, index) => <li key={`${error.external_id || error.resource}-${index}`}>{error.resource}{error.external_id ? ` ${error.external_id}` : ""}: {error.error}</li>)}</ul></div> : <p role="status">No supplier import errors.</p>}
                </div> : <p style={{ marginTop: 12 }}>No supplier import has run for this connection.</p>}
              </div>
            </article>;
          })}
        </div>
      )}
    </section>
    <section className="panel" style={{ marginTop: 24, padding: 24 }} aria-labelledby="erp-sync-history-title">
      <div className="eyebrow">Accounts payable</div><h2 id="erp-sync-history-title">ERP synchronization history</h2>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", margin: "16px 0" }}>
        <label>Provider <select className="input" value={syncProvider} onChange={(event) => setSyncProvider(event.target.value as typeof syncProvider)}><option value="">All supported providers</option><option value="xero">Xero</option><option value="quickbooks">QuickBooks</option></select></label>
        <label>Status <select className="input" value={syncState} onChange={(event) => setSyncState(event.target.value as typeof syncState)}><option value="">All statuses</option>{(["pending", "claimed", "succeeded", "failed", "ambiguous", "abandoned"] as const).map((state) => <option key={state} value={state}>{state}</option>)}</select></label>
      </div>
      {syncHistory.isLoading ? <p role="status">Loading synchronization history…</p>
        : syncHistory.isError ? <div role="alert"><p>{(syncHistory.error as { response?: { status?: number } })?.response?.status === 403 ? "You don’t have permission to view synchronization history." : getErrorMessage(syncHistory.error, "Synchronization history is unavailable.")}</p><button className="btn-secondary" onClick={() => void syncHistory.refetch()}>Try again</button></div>
          : !syncAttempts.length ? <p role="status">No synchronization attempts match these filters.</p>
            : <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", minWidth: 760 }}><thead><tr><th align="left">Provider</th><th align="left">State</th><th align="left">Document</th><th align="left">Accounting bill</th><th align="left">Attempt</th><th align="left">Created</th><th></th></tr></thead><tbody>{syncAttempts.map((attempt) => <tr key={attempt.attempt_id}>
              <td>{attempt.provider === "quickbooks" ? "QuickBooks" : "Xero"}</td><td>{attempt.state}</td><td>{attempt.document_id}</td><td>{attempt.external_bill_id || "—"}</td><td>{attempt.attempt_number}</td><td>{new Date(attempt.created_at).toLocaleString()}</td><td><button className="btn-secondary" onClick={() => setSelectedAttemptId(attempt.attempt_id)}>Details</button></td>
            </tr>)}</tbody></table></div>}
      {syncHistory.hasNextPage && <button className="btn-secondary" style={{ marginTop: 14 }} disabled={syncHistory.isFetchingNextPage} onClick={() => void syncHistory.fetchNextPage()}>{syncHistory.isFetchingNextPage ? "Loading…" : "Load more"}</button>}
    </section>
    {selectedAttemptId && <div role="dialog" aria-modal="true" aria-labelledby="sync-attempt-title" className="panel" style={{ position: "fixed", inset: "10% 5% auto auto", width: "min(560px, 90vw)", zIndex: 100, padding: 24, boxShadow: "0 18px 60px rgba(16,21,45,.2)" }}>
      <h2 id="sync-attempt-title">Synchronization attempt</h2><dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "8px 16px", margin: "18px 0" }}>
        {syncAttempt.isLoading ? <dd role="status">Loading attempt…</dd> : syncAttempt.isError ? <dd role="alert">{getErrorMessage(syncAttempt.error, "Attempt details are unavailable.")}</dd> : syncAttempt.data && <><dt>Attempt</dt><dd>{syncAttempt.data.attempt_id}</dd><dt>Provider</dt><dd>{syncAttempt.data.provider}</dd><dt>State</dt><dd>{syncAttempt.data.state}</dd><dt>Correlation</dt><dd>{syncAttempt.data.correlation_id || "—"}</dd><dt>Message</dt><dd>{syncAttempt.data.message || "No safe message provided."}</dd><dt>Reason blocked</dt><dd>{syncAttempt.data.retry_blocked_reason || "—"}</dd><dt>Next attempt</dt><dd>{syncAttempt.data.next_attempt_at ? new Date(syncAttempt.data.next_attempt_at).toLocaleString() : "—"}</dd></>}
        <dt>Invoice sync state</dt><dd>{syncDocumentStatus.isLoading ? "Loading…" : syncDocumentStatus.isError ? getErrorMessage(syncDocumentStatus.error, "Unavailable.") : syncDocumentStatus.data ? <>{syncDocumentStatus.data.latest_state}{syncDocumentStatus.data.external_bill_id ? ` · bill ${syncDocumentStatus.data.external_bill_id}` : " · no accounting bill"}{syncDocumentStatus.data.reconciliation_required ? " · reconcile before retrying" : ""}</> : "—"}</dd>
      </dl>
      {syncAttempt.data && <p style={{ fontSize: 12, opacity: .8, marginTop: -6 }}>A retry only asks the worker to run again. It cannot bypass approval, an active attempt or a terminal success, and it never creates a second bill for the same invoice.</p>}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        {syncAttempt.data?.retryable ? <button className="btn-primary" onClick={() => void requestRetry(syncAttempt.data!.document_id)} disabled={retrying || !access.canManage}>{retrying ? "Requesting…" : "Request synchronization retry"}</button> : null}
        {syncAttempt.data && !syncAttempt.data.retryable ? <span style={{ fontSize: 12, opacity: .8 }}>{syncAttempt.data.retry_blocked_reason || "This attempt cannot be retried."}</span> : null}
        {!access.isLoading && !access.canManage ? <span style={{ fontSize: 12, opacity: .8 }}>Finance management permission is required to request a retry.</span> : null}
        <button className="btn-secondary" onClick={() => setSelectedAttemptId(null)}>Close</button>
      </div>
    </div>}
    <section className="panel" style={{ marginTop: 24, padding: 24 }}><div className="eyebrow">Accounts payable</div><h2>Tax-code mappings</h2><p className="page-subtitle">Map the invoice tax rate/code to the corresponding tax code in each accounting provider. Use the external ID from your provider. Apply the database migration before saving.</p>
      <form onSubmit={saveMapping} style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))", gap:12, marginTop:16 }}>
        <label>Provider<select className="input" value={provider} onChange={e=>setProvider(e.target.value as "quickbooks"|"xero")}><option value="quickbooks">QuickBooks</option><option value="xero">Xero</option></select></label>
        <label>Source tax rate (%)<input className="input" type="number" min="0" max="100" step="0.0001" value={rate} onChange={e=>setRate(e.target.value)} required /></label>
        <label>Source tax code (optional)<input className="input" value={sourceCode} onChange={e=>setSourceCode(e.target.value)} placeholder="e.g. VAT-7.5" /></label>
        <label>Provider tax-code ID<input className="input" value={externalId} onChange={e=>setExternalId(e.target.value)} required placeholder="External ID" /></label>
        <label>Provider tax-code name<input className="input" value={externalName} onChange={e=>setExternalName(e.target.value)} placeholder="e.g. Standard VAT" /></label>
        <div style={{ display:"flex", alignItems:"end" }}><button className="btn-primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Save mapping"}</button></div>
      </form>
      <div style={{ overflowX:"auto", marginTop:20 }}><table style={{ width:"100%", borderCollapse:"collapse" }}><thead><tr><th align="left">Provider</th><th align="left">Source rate</th><th align="left">Source code</th><th align="left">External tax code</th><th align="left">Status</th><th></th></tr></thead><tbody>{mappings.map(m=><tr key={m.id}><td>{m.provider}</td><td>{m.source_tax_rate}%</td><td>{m.source_tax_code || "—"}</td><td>{m.external_tax_code_name || m.external_tax_code_id}</td><td>{m.is_active ? "Active" : "Inactive"}</td><td>{m.is_active && <button className="btn-secondary" onClick={()=>void deactivate(m.id)} aria-label="Deactivate mapping"><Trash2 size={14}/></button>}</td></tr>)}{!mappings.length && <tr><td colSpan={6} style={{ padding:16, opacity:.7 }}>No tax mappings loaded yet. If you have existing mappings, check that the migration is applied and reload.</td></tr>}</tbody></table></div>
      <p style={{ marginTop:16, fontSize:13, opacity:.8 }}>Safety note: this configuration screen does not itself prove that a provider will accept a tax code or calculate the expected total. Verify both providers in their sandbox before using taxable bills in production.</p>
    </section></DashboardLayout>;
}
