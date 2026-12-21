"use client";

/**
 * Chart of Accounts — /dashboard/settings/accounting
 *
 * Composition transcribed from the approved Stitch frame
 * `291d30c7ec0d40c1b99ea7fa32ef895a` ("General Settings: Chart of Accounts"):
 * page header, a left settings sub-navigation card, a summary card with the
 * three metric tiles, and the accounts table card.
 *
 * Data honesty:
 *   - Every metric is counted from the chart-of-accounts contract. The frame's
 *     sample "142 accounts", "96.4 % auto-coding coverage" and "30-day volume"
 *     column have no customer contract, so they are not drawn; the table keeps
 *     the frame's columns that do exist (GL code, account name, category,
 *     status) and adds the row actions this screen owns.
 *   - The header chip reads SYNCED only when an accounting provider is actually
 *     connected for this workspace; otherwise it reads NOT CONNECTED.
 *   - "Sync Now" calls POST /ap/chart-of-accounts/sync — the real ERP pull.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { apApi, type ChartOfAccount } from "@/api/ap";
import { getErrorMessage } from "@/api/client";
import { accountCounts, filterAccounts } from "@/lib/chartOfAccounts";
import { useIntegrations, useSyncChartOfAccounts } from "@/hooks/useAP";
import { useAppStore } from "@/store/useAppStore";
import { Icon } from "@/components/stitch/payments/payment-ui";
import {
  AccountEditor,
  AccountStatusPill,
  MetricTile,
  emptyAccountDraft,
  draftFromAccount,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  FIELD,
  LABEL,
  type AccountDraft,
} from "@/components/stitch/settings/ChartOfAccountsPanels";
import "@/app/stitch-features.css";

type NavItem = { label: string; icon: string; href?: string };

/* Only destinations that exist. The frame's "Tax & Compliance" and
   "Notifications" sections have no customer surface yet, so they are rendered
   as unavailable rather than linking somewhere that would 404. */
const SETTINGS_NAV: NavItem[] = [
  { label: "Company Profile", icon: "domain", href: "/dashboard/settings/organization?section=general" },
  { label: "ERP & Integrations", icon: "sync_alt", href: "/integrations" },
  { label: "Chart of Accounts", icon: "account_tree" },
  { label: "Approval Workflows", icon: "rule", href: "/dashboard/settings/ap-rules" },
  { label: "Tax & Compliance", icon: "gavel" },
  { label: "Notifications", icon: "notifications_active" },
];

const PROVIDER_LABEL: Record<string, string> = {
  quickbooks: "QuickBooks",
  xero: "Xero",
  sage: "Sage",
  netsuite: "NetSuite",
};

function statusOf(error: unknown) {
  return (error as { response?: { status?: number } } | null)?.response?.status;
}

function SettingsSubNav() {
  return (
    <aside className="col-span-12 lg:col-span-3 bg-surface-white border border-border-subtle rounded-xl p-2 shadow-sm">
      <nav aria-label="Settings Sections" className="flex flex-col gap-1">
        {SETTINGS_NAV.map((item) => {
          const active = item.label === "Chart of Accounts";
          if (active) {
            return (
              <span
                key={item.label}
                aria-current="page"
                className="flex items-center justify-between px-3 min-h-[44px] rounded-lg text-label-md font-label-md bg-surface-container-low text-primary font-semibold border border-border-strong"
              >
                <span className="flex items-center gap-3">
                  <Icon name={item.icon} className="text-[18px]" />
                  <span>{item.label}</span>
                </span>
                <Icon name="chevron_right" className="text-[16px]" />
              </span>
            );
          }
          if (!item.href) {
            return (
              <span
                key={item.label}
                aria-disabled="true"
                title="Not available in this workspace yet"
                className="flex items-center gap-3 px-3 min-h-[44px] rounded-lg text-label-md font-label-md text-text-secondary opacity-60 cursor-not-allowed"
              >
                <Icon name={item.icon} className="text-[18px]" />
                <span>{item.label}</span>
              </span>
            );
          }
          return (
            <Link
              key={item.label}
              href={item.href}
              className="flex items-center gap-3 px-3 min-h-[44px] rounded-lg text-label-md font-label-md text-text-secondary hover:bg-surface-container-low hover:text-on-surface transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-primary-container"
            >
              <Icon name={item.icon} className="text-[18px]" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}

export default function ChartOfAccountsStitch() {
  const workspaceId = useAppStore((state) => state.activeWorkspace?.id);
  const queryClient = useQueryClient();
  const integrations = useIntegrations();
  const syncChart = useSyncChartOfAccounts();

  const accountsQuery = useQuery({
    queryKey: ["chart-of-accounts", "all", workspaceId],
    queryFn: () => apApi.listChartOfAccounts(true),
    enabled: Boolean(workspaceId),
    staleTime: 60_000,
  });

  const accounts: ChartOfAccount[] = useMemo(() => accountsQuery.data ?? [], [accountsQuery.data]);
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [draft, setDraft] = useState<AccountDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const { active: activeCount, postable: postableCount, inactive: inactiveCount } = accountCounts(accounts);

  const connected = (integrations.data ?? []).filter((connection) => connection.is_active);
  const providerLabel = connected.length
    ? connected.map((connection) => PROVIDER_LABEL[connection.provider] ?? connection.provider).join(", ")
    : null;

  const visible = useMemo(() => filterAccounts(accounts, { search, showInactive }), [accounts, search, showInactive]);

  const denied = statusOf(accountsQuery.error) === 403;
  const loadError = accountsQuery.isError
    ? denied
      ? "You don’t have permission to view the chart of accounts. Ask a workspace admin for accounting access."
      : getErrorMessage(accountsQuery.error, "Could not load the chart of accounts.")
    : null;

  async function reload() {
    await queryClient.invalidateQueries({ queryKey: ["chart-of-accounts"] });
  }

  async function seed() {
    setSeeding(true);
    try {
      const result = await apApi.seedChartOfAccounts();
      toast.success(
        result.created
          ? `Added ${result.created} starter account${result.created === 1 ? "" : "s"}.`
          : "Starter accounts are already present.",
      );
      await reload();
    } catch (error) {
      toast.error(getErrorMessage(error, "Could not load the starter chart of accounts."));
    } finally {
      setSeeding(false);
    }
  }

  async function save() {
    if (!draft) return;
    if (!draft.account_code.trim() || !draft.account_name.trim()) {
      toast.error("Account code and name are required.");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        account_code: draft.account_code.trim(),
        account_name: draft.account_name.trim(),
        account_type: draft.account_type,
        account_subtype: draft.account_subtype.trim() || null,
        is_postable: draft.is_postable,
        is_active: draft.is_active,
      };
      if (draft.id) await apApi.updateChartOfAccount(draft.id, payload);
      else await apApi.createChartOfAccount(payload);
      toast.success(draft.id ? "Account updated." : "Account added.");
      setDraft(null);
      await reload();
    } catch (error) {
      toast.error(getErrorMessage(error, "Could not save this account."));
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(account: ChartOfAccount) {
    setBusyId(account.id);
    try {
      if (account.is_active) await apApi.deactivateChartOfAccount(account.id);
      else await apApi.updateChartOfAccount(account.id, { is_active: true });
      toast.success(account.is_active ? "Account deactivated." : "Account reactivated.");
      await reload();
    } catch (error) {
      toast.error(getErrorMessage(error, "Could not update this account."));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="sf-frame">
      <div className="w-full bg-page-bg min-h-screen">
        <div className="p-6 max-w-6xl mx-auto flex flex-col gap-6">
          <div className="flex flex-col gap-1">
            <h1 className="text-headline-md font-headline-md text-on-surface">General Settings</h1>
            <p className="text-body-md font-body-md text-text-secondary">
              Configure organization preferences, ERP synchronization, and financial ledger controls.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <SettingsSubNav />

            <section className="col-span-12 lg:col-span-9 flex flex-col gap-6">
              {/* Summary header and the two real actions */}
              <div className="bg-surface-white border border-border-subtle rounded-xl p-6 shadow-sm flex flex-col gap-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex flex-col gap-1 max-w-xl">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h2 className="text-headline-sm font-headline-sm text-on-surface">Chart of Accounts</h2>
                      {providerLabel ? (
                        <span className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full bg-success-bg text-success-text text-label-sm font-label-sm">
                          <Icon name="check_circle" className="text-[14px]" />
                          <span>SYNCED</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full bg-surface-container-low text-text-secondary text-label-sm font-label-sm">
                          <Icon name="link_off" className="text-[14px]" />
                          <span>NOT CONNECTED</span>
                        </span>
                      )}
                    </div>
                    <p className="text-body-md font-body-md text-text-secondary">
                      Manage the General Ledger accounts used for invoice line-item coding. InvoiAI never invents an
                      account: a line whose account is missing here waits for review.
                    </p>
                  </div>
                  <div className="flex items-center gap-3 flex-wrap">
                    <button
                      type="button"
                      className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-lg bg-surface-white border border-border-subtle text-on-surface text-label-md font-label-md hover:bg-surface-container-low hover:border-border-strong transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-primary-container"
                      onClick={() => syncChart.mutate()}
                      disabled={syncChart.isPending || denied}
                    >
                      <Icon name="sync" className={`text-[18px]${syncChart.isPending ? " sf-pulse" : ""}`} />
                      <span>{syncChart.isPending ? "Syncing…" : "Sync Now"}</span>
                    </button>
                    <button
                      type="button"
                      className="inline-flex items-center gap-2 px-5 min-h-[44px] rounded-lg bg-primary-container hover:bg-primary text-on-primary text-label-md font-label-md transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-primary-container"
                      onClick={() => setDraft({ ...emptyAccountDraft })}
                      disabled={denied}
                      aria-label="Manage Chart of Accounts — add an account"
                    >
                      <span>Manage Chart of Accounts</span>
                      <Icon name="arrow_forward" className="text-[18px]" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-border-subtle">
                  <MetricTile
                    label="ACTIVE GL ACCOUNTS"
                    value={accountsQuery.isLoading ? "—" : String(activeCount)}
                    note={`of ${accounts.length} in the chart`}
                  />
                  <MetricTile
                    label="ERP CONNECTION"
                    size="text"
                    value={providerLabel ? `Connected to ${providerLabel}` : "No provider connected"}
                    note={providerLabel ? "Chart sync available" : "Load the starter chart"}
                  />
                  <MetricTile
                    label="POSTABLE FOR CODING"
                    value={accountsQuery.isLoading ? "—" : String(postableCount)}
                    note={postableCount > 0 ? "Available to invoice lines" : "Coding will hold for review"}
                    noteTone={postableCount > 0 ? "success" : "warning"}
                  />
                </div>
              </div>

              {draft && (
                <AccountEditor
                  draft={draft}
                  saving={saving}
                  onChange={setDraft}
                  onCancel={() => setDraft(null)}
                  onSave={() => void save()}
                />
              )}

              {/* Accounts table card */}
              <div className="bg-surface-white border border-border-subtle rounded-xl shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b border-border-subtle flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-col gap-0.5">
                    <h3 className="text-title-md font-title-md text-on-surface">Chart of Accounts</h3>
                    <span className="text-body-sm font-body-sm text-text-secondary">
                      {accountsQuery.isLoading
                        ? "Loading accounts…"
                        : `${visible.length} of ${accounts.length} account${accounts.length === 1 ? "" : "s"} shown · ${postableCount} open to invoice coding`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowInactive((value) => !value)}
                    aria-pressed={showInactive}
                    className="text-label-md font-label-md text-primary hover:underline inline-flex items-center gap-1 min-h-[44px] px-2 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-container"
                  >
                    <span>{showInactive ? `Hide ${inactiveCount} inactive` : `View all ${accounts.length} accounts`}</span>
                    <Icon name={showInactive ? "visibility_off" : "visibility"} className="text-[16px]" />
                  </button>
                </div>

                {/* Filters — the frame has no search bar, but these controls are
                    how the chart is actually managed, so they stay in toolbar form. */}
                <div className="px-6 py-3 border-b border-border-subtle bg-page-bg/60 flex flex-wrap items-center gap-2.5">
                  <div className="relative flex-1 min-w-[180px] max-w-[260px]">
                    <Icon name="search" className="text-[18px] text-text-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      className={`${FIELD} pl-10`}
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Search GL code or name"
                      aria-label="Search chart of accounts"
                      type="search"
                    />
                  </div>
                  <span className={`${LABEL} whitespace-nowrap`}>
                    {activeCount} active · {postableCount} postable
                  </span>
                  <div className="ml-auto flex items-center gap-2">
                    <button
                      type="button"
                      className="inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-lg bg-surface-white border border-border-subtle text-on-surface text-label-md font-label-md hover:bg-surface-container-low hover:border-border-strong transition-all duration-150 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary-container"
                      onClick={() => void seed()}
                      disabled={seeding}
                    >
                      <Icon name="auto_awesome" className={`text-[16px]${seeding ? " sf-pulse" : ""}`} />
                      {seeding ? "Loading…" : "Load starter accounts"}
                    </button>
                    <button
                      type="button"
                      className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 rounded-lg bg-primary-container text-on-primary text-label-md font-label-md hover:bg-primary transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-primary-container"
                      onClick={() => setDraft({ ...emptyAccountDraft })}
                      disabled={denied}
                    >
                      <Icon name="add_circle" className="text-[16px]" />
                      Add account
                    </button>
                  </div>
                </div>

                {postableCount === 0 && !accountsQuery.isLoading && !loadError && accounts.length > 0 && (
                  <div className="mx-6 mt-4 px-4 py-3 rounded-lg bg-warning-bg text-warning-text text-body-sm font-body-sm flex items-start gap-2">
                    <Icon name="warning" className="text-[16px]" />
                    <span>
                      <strong>No active, postable account.</strong> AP coding has nowhere to assign an invoice line, so
                      every line will wait for review. Reactivate an account or add one before coding invoices.
                    </span>
                  </div>
                )}

                {accountsQuery.isLoading ? (
                  <div className="p-6 flex flex-col gap-2" aria-busy="true" aria-live="polite">
                    {[0, 1, 2, 3, 4].map((row) => (
                      <div key={row} className="h-12 rounded-lg bg-surface-container-low sf-pulse" />
                    ))}
                  </div>
                ) : loadError ? (
                  <div className="p-6 flex flex-col gap-3">
                    <p className="text-body-md font-body-md text-error-text">{loadError}</p>
                    {!denied && (
                      <button type="button" className={BUTTON_QUIET} onClick={() => void reload()}>
                        <Icon name="refresh" className="text-[18px]" />
                        Try again
                      </button>
                    )}
                  </div>
                ) : accounts.length === 0 ? (
                  <div className="p-10 flex flex-col items-center text-center gap-3">
                    <span className="w-12 h-12 rounded-xl bg-primary-fixed/60 text-primary flex items-center justify-center">
                      <Icon name="account_balance" className="text-[24px]" />
                    </span>
                    <h4 className="text-title-md font-title-md text-on-surface">No chart of accounts yet</h4>
                    <p className="text-body-md font-body-md text-text-secondary max-w-md">
                      AP coding cannot assign an account until the chart exists. Load a standard starter chart, then
                      adjust it to match your books.
                    </p>
                    <button type="button" className={BUTTON_PRIMARY} onClick={() => void seed()} disabled={seeding}>
                      <Icon name="auto_awesome" className={`text-[18px]${seeding ? " sf-pulse" : ""}`} />
                      {seeding ? "Loading starter chart…" : "Load starter chart of accounts"}
                    </button>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <caption className="sr-only">Chart of accounts</caption>
                      <thead>
                        <tr className="h-10 bg-page-bg border-b border-border-subtle">
                          <th scope="col" className="pl-6 pr-2 w-[92px] text-label-sm font-label-sm text-text-secondary uppercase">GL Code</th>
                          <th scope="col" className="px-3 text-label-sm font-label-sm text-text-secondary uppercase">Account Name</th>
                          <th scope="col" className="px-3 text-label-sm font-label-sm text-text-secondary uppercase">Category</th>
                          <th scope="col" className="px-3 w-[112px] text-label-sm font-label-sm text-text-secondary uppercase">Status</th>
                          <th scope="col" className="pl-3 pr-6 w-[176px] text-label-sm font-label-sm text-text-secondary uppercase text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-subtle">
                        {visible.map((account) => (
                          <tr key={account.id} className="h-12 hover:bg-page-bg transition-colors">
                            <td className="pl-6 pr-2 text-financial-amount-md font-financial-amount-md text-on-surface tabular-nums">
                              {account.account_code}
                            </td>
                            <td className="px-3 text-body-md font-body-md text-on-surface font-medium">
                              {account.account_name}
                            </td>
                            <td className="px-3 text-body-md font-body-md text-text-secondary">
                              {account.account_type ? (
                                <span className="capitalize">{account.account_type}</span>
                              ) : (
                                "—"
                              )}
                              {account.account_subtype ? (
                                <span className="text-body-sm font-body-sm"> · {account.account_subtype}</span>
                              ) : null}
                            </td>
                            <td className="px-3">
                              <AccountStatusPill account={account} />
                            </td>
                            <td className="pl-3 pr-6 text-right whitespace-nowrap">
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 h-8 px-2 rounded-lg text-body-sm font-body-sm text-text-secondary hover:bg-surface-container-low hover:text-on-surface transition-colors focus:outline-none focus:ring-2 focus:ring-primary-container"
                                onClick={() => setDraft(draftFromAccount(account))}
                                aria-label={`Edit ${account.account_name}`}
                              >
                                <Icon name="edit" className="text-[15px]" />
                                Edit
                              </button>
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 h-8 px-2 rounded-lg text-body-sm font-body-sm text-text-secondary hover:bg-surface-container-low hover:text-on-surface transition-colors disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary-container"
                                onClick={() => void toggleActive(account)}
                                disabled={busyId === account.id}
                                aria-label={`${account.is_active ? "Deactivate" : "Reactivate"} ${account.account_name}`}
                              >
                                <Icon name={busyId === account.id ? "progress_activity" : "power_settings_new"} className={`text-[15px]${busyId === account.id ? " sf-pulse" : ""}`} />
                                {account.is_active ? "Deactivate" : "Reactivate"}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {visible.length === 0 && (
                      <p className="px-6 py-6 text-body-md font-body-md text-text-secondary">
                        No accounts match “{search}”. {showInactive ? "" : "Inactive accounts are hidden."}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
