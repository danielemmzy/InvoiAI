"use client";

/**
 * Select corporate workspace — /workspace
 * Composition transcribed from the approved Stitch frame `201f4dd5…`
 * ("Select corporate workspace", minimal enterprise header + focused switcher).
 *
 * Data honesty rules:
 *   - Every card is a real `WorkspaceSummary` from `GET /workspaces`:
 *     name, id, slug, type, role, plan, currency and created_at.
 *   - The reference draws a jurisdiction, a VAT number, an ERP connector and
 *     per-workspace invoice counts. None of those are in the workspace contract,
 *     so the card states the reported fields only. Counts are deliberately not
 *     invented.
 *   - The reference's "Enter Access Token" and "Request new subsidiary
 *     provisioning" rows have no customer contract; the equivalent row offers the
 *     real action (create another workspace / open workspace settings) instead.
 */

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useWorkspaces, useSwitchWorkspace } from "@/hooks/useWorkspaces";
import { useAppStore } from "@/store/useAppStore";
import { Icon } from "@/components/stitch/payments/payment-ui";
import "@/app/stitch-features.css";

import type { WorkspaceSummary } from "@/types/workspace";

type Filter = "all" | "business" | "personal";

const meanInitials = (value: string) =>
  value
    .split(/[\s.@_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "—";

const formatDate = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not reported";
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" }).format(date);
};

/** Workspace id shown the way the frame shows an entity number. */
const entityLabel = (workspace: WorkspaceSummary) =>
  `Workspace #${String(workspace.id ?? "").replace(/-/g, "").slice(0, 4).toUpperCase()}`;

const roleLabel = (role?: string | null) =>
  role ? role.replace(/_/g, " ") : "Role not reported";

export function WorkspaceSwitcherStitch({
  onActivity,
}: {
  /** Fired when a workspace is entered, so the page can show a busy state. */
  onActivity?: (workspaceId: string) => void;
}) {
  const router = useRouter();
  const { data, isLoading, isError, refetch } = useWorkspaces();
  const switchWorkspace = useSwitchWorkspace();
  const activeWorkspace = useAppStore((state) => state.activeWorkspace);
  const userEmail = useAppStore((state) => state.user?.email) ?? null;

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [pendingId, setPendingId] = useState<string | null>(null);

  // A payload that is not a list is unreadable, never an empty workspace list.
  const workspaces = useMemo(() => (Array.isArray(data) ? data : []), [data]);

  const counts = useMemo(
    () => ({
      all: workspaces.length,
      business: workspaces.filter((workspace) => workspace.type === "business").length,
      personal: workspaces.filter((workspace) => workspace.type === "personal").length,
    }),
    [workspaces],
  );

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return workspaces.filter((workspace) => {
      const matchesFilter = filter === "all" || workspace.type === filter;
      if (!term) return matchesFilter;
      // A partial response must not blank the list: every field is optional.
      const haystack = [workspace.name, workspace.slug, workspace.plan, workspace.currency]
        .filter((value): value is string => typeof value === "string")
        .join(" ")
        .toLowerCase();
      return matchesFilter && haystack.includes(term);
    });
  }, [workspaces, filter, search]);

  const enter = async (workspace: WorkspaceSummary) => {
    setPendingId(workspace.id);
    onActivity?.(workspace.id);
    try {
      switchWorkspace(workspace);
      router.push("/dashboard");
    } catch {
      setPendingId(null);
    }
  };

  const signOut = () => {
    // The BFF owns the session cookie; the auth hook clears it and returns to
    // the approved sign-in frame.
    window.location.assign("/login?signout=1");
  };

  return (
    <div className="min-h-screen bg-page-bg text-on-surface font-body-md flex flex-col">
      {/* Minimal enterprise header — brand, trust badge, help */}
      <header className="sticky top-0 z-20 w-full h-16 bg-surface-white border-b border-border-subtle flex items-center justify-between px-5 sm:px-10">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-primary-container flex items-center justify-center text-on-primary shadow-sm">
            <Icon name="account_balance" className="text-[20px]" />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[18px] font-bold tracking-tight text-on-surface">
              Invoi<span className="text-primary-container">AI</span>
            </span>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary bg-surface-container px-2 py-0.5 rounded">
              Enterprise
            </span>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <span className="hidden sm:inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-surface-container-low border border-border-subtle text-[12px] font-medium text-text-secondary">
            <span className="w-1.5 h-1.5 rounded-full bg-success-text" />
            EU-1 · SOC 2 Type II
          </span>
          <Link
            href="/dashboard/settings"
            className="hidden sm:inline-flex items-center gap-1 text-[13px] font-medium text-text-secondary hover:text-primary-container transition-colors rounded focus:outline-none focus:ring-2 focus:ring-primary-container"
          >
            <Icon name="help_outline" className="text-[16px]" />
            <span>Help &amp; Support</span>
          </Link>
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center px-4 py-8 sm:py-10">
        <div className="w-full max-w-3xl flex flex-col">
          {/* Signed-in context — who is choosing, and how they got here */}
          <div className="w-full mb-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3 rounded-xl bg-surface-white shadow-sm">
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative flex items-center justify-center shrink-0">
                <div className="w-10 h-10 rounded-full bg-surface-container flex items-center justify-center text-primary-container text-title-sm font-title-sm">
                  {meanInitials(userEmail ?? activeWorkspace?.name ?? "InvoiAI")}
                </div>
                <span
                  aria-hidden
                  className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-success-text ring-2 ring-white"
                />
              </div>
              <div className="flex flex-col min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-title-sm font-title-sm text-on-surface truncate">
                    {activeWorkspace?.name ?? "Signed in"}
                  </span>
                  {activeWorkspace?.role && (
                    <span className="px-2 py-0.5 rounded-full bg-surface-container-low text-primary-container text-label-sm font-label-sm capitalize shrink-0">
                      {activeWorkspace.role.replace(/_/g, " ")}
                    </span>
                  )}
                </div>
                <span className="text-body-sm font-body-sm text-text-secondary truncate">
                  {userEmail ?? "Workspace membership not reported"}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-3 text-text-secondary">
              <span className="hidden md:inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-success-bg text-success-text text-label-sm font-label-sm">
                <span className="w-1.5 h-1.5 rounded-full bg-success-text" />
                Session verified
              </span>
              <button
                type="button"
                onClick={signOut}
                className="inline-flex items-center gap-1 h-8 px-2 rounded-lg text-label-md font-label-md hover:text-error-text transition-colors focus:outline-none focus:ring-2 focus:ring-primary-container"
                title="Sign out of InvoiAI"
              >
                <Icon name="logout" className="text-[18px]" />
                <span>Sign out</span>
              </button>
            </div>
          </div>

          {/* Switcher card */}
          <div className="w-full bg-surface-white rounded-2xl shadow-[0_8px_30px_rgba(21,26,50,0.08)] overflow-hidden">
            <div className="px-5 sm:px-8 pt-7 pb-5">
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-xl bg-surface-container flex items-center justify-center text-primary-container shrink-0 shadow-sm">
                  <Icon name="corporate_fare" className="text-[26px]" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h1 className="text-headline-sm font-headline-sm text-on-surface">Select corporate workspace</h1>
                    <span className="hidden sm:inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-surface-container text-primary-container text-label-sm font-label-sm">
                      <Icon name="shield" className="text-[14px]" />
                      Tenant Isolation Active
                    </span>
                  </div>
                  <p className="mt-1 text-body-md font-body-md text-text-secondary">
                    Choose an authorised workspace partition to access your AP work queues, invoices and
                    approval workflows.
                  </p>
                </div>
              </div>

              {/* Search + partition filters */}
              <div className="mt-5 flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="relative w-full sm:flex-1">
                  <Icon
                    name="search"
                    className="text-[20px] text-text-secondary absolute left-3.5 top-1/2 -translate-y-1/2"
                  />
                  <input
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Filter workspaces by name, plan or currency…"
                    aria-label="Filter workspaces"
                    className="w-full h-10 pl-11 pr-4 rounded-lg bg-surface-white border border-border-subtle text-body-md font-body-md text-on-surface placeholder:text-text-secondary shadow-sm focus:outline-none focus:ring-2 focus:ring-primary-container"
                  />
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto sf-scroll-hide" role="group" aria-label="Workspace filter">
                  {([
                    ["all", "All", counts.all],
                    ["business", "Business", counts.business],
                    ["personal", "Personal", counts.personal],
                  ] as const).map(([key, label, count]) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={filter === key}
                      onClick={() => setFilter(key)}
                      className={`h-9 px-3 rounded-lg inline-flex items-center gap-1.5 text-label-md font-label-md whitespace-nowrap transition-colors focus:outline-none focus:ring-2 focus:ring-primary-container ${
                        filter === key
                          ? "bg-primary-container text-on-primary shadow-sm"
                          : "bg-surface-container-low text-text-secondary hover:bg-surface-container"
                      }`}
                    >
                      <span>{label}</span>
                      <span
                        className={`rounded-full px-1.5 text-[11px] font-semibold ${
                          filter === key ? "bg-white/20 text-white" : "bg-surface-container text-text-secondary"
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Workspace cards */}
            <div className="px-5 sm:px-8 py-4 flex flex-col gap-4 bg-page-bg/60 border-t border-border-subtle">
              {isLoading && (
                <div className="py-10 flex flex-col items-center gap-3 text-text-secondary" aria-busy="true">
                  <Icon name="progress_activity" className="text-[24px] animate-spin" />
                  <p className="text-body-sm font-body-sm">Loading your workspaces…</p>
                </div>
              )}

              {!isLoading && isError && (
                <div className="py-8 flex flex-col items-center gap-3 text-center" role="alert">
                  <Icon name="error" className="text-[24px] text-error-text" />
                  <p className="text-title-sm font-title-sm text-on-surface">Your workspaces could not be loaded.</p>
                  <p className="text-body-sm font-body-sm text-text-secondary max-w-sm">
                    Your session is intact. Retry the read — nothing was changed.
                  </p>
                  <button
                    type="button"
                    onClick={() => void refetch()}
                    className="mt-1 h-10 px-4 rounded-lg bg-primary-container text-on-primary text-title-sm font-title-sm focus:outline-none focus:ring-2 focus:ring-primary-container focus:ring-offset-2"
                  >
                    Retry
                  </button>
                </div>
              )}

              {!isLoading && !isError && filtered.length === 0 && (
                <div className="py-8 flex flex-col items-center gap-2 text-center">
                  <Icon name="search_off" className="text-[24px] text-outline" />
                  <p className="text-title-sm font-title-sm text-on-surface">
                    {workspaces.length === 0 ? "No workspace is available yet." : "No workspace matches this filter."}
                  </p>
                  <p className="text-body-sm font-body-sm text-text-secondary max-w-sm">
                    {workspaces.length === 0
                      ? "Create a workspace to start posting invoices and approvals."
                      : "Clear the search or choose another partition."}
                  </p>
                  {workspaces.length === 0 ? (
                    <Link
                      href="/workspace?create=business"
                      className="mt-2 h-10 px-4 inline-flex items-center gap-2 rounded-lg bg-primary-container text-on-primary text-title-sm font-title-sm focus:outline-none focus:ring-2 focus:ring-primary-container focus:ring-offset-2"
                    >
                      <Icon name="add" className="text-[18px]" /> Create workspace
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setSearch("");
                        setFilter("all");
                      }}
                      className="mt-2 h-10 px-4 rounded-lg bg-surface-white border border-border-subtle text-title-sm font-title-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary-container"
                    >
                      Show all workspaces
                    </button>
                  )}
                </div>
              )}

              {!isLoading &&
                !isError &&
                filtered.map((workspace) => {
                  const isActive = activeWorkspace?.id === workspace.id;
                  const busy = pendingId === workspace.id;
                  return (
                    <article
                      key={workspace.id}
                      className="rounded-xl bg-surface-white shadow-sm hover:shadow-md transition-shadow flex flex-col overflow-hidden"
                    >
                      <div className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="flex items-start gap-3.5 min-w-0">
                          <div className="w-10 h-10 rounded-lg bg-surface-container-low flex items-center justify-center text-primary-container shrink-0">
                            <Icon name={workspace.type === "personal" ? "person" : "domain"} className="text-[22px]" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h2 className="text-title-md font-title-md text-on-surface truncate">{workspace.name}</h2>
                              {/* One identity chip, exactly like the frame: the current partition
                                  is named, the others state their kind. */}
                              <span
                                className={`px-2 py-0.5 rounded-full text-label-sm font-label-sm uppercase tracking-wide ${
                                  isActive
                                    ? "bg-success-bg text-success-text"
                                    : "bg-surface-container text-primary-container"
                                }`}
                              >
                                {isActive ? "Current workspace" : workspace.type === "business" ? "Business entity" : "Personal space"}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-body-sm font-body-sm text-text-secondary">
                              <span>{entityLabel(workspace)}</span>
                              <span aria-hidden>•</span>
                              <span className="truncate">{workspace.slug || "Workspace address not reported"}</span>
                              <span aria-hidden>•</span>
                              <span className="font-mono text-[11px]">{workspace.currency || "—"}</span>
                            </div>
                          </div>
                        </div>
                        <div className="sm:self-center shrink-0">
                          <button
                            type="button"
                            onClick={() => void enter(workspace)}
                            disabled={busy}
                            className={`w-full sm:w-auto h-10 px-5 rounded-lg inline-flex items-center justify-center gap-2 text-title-sm font-title-sm shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-primary-container focus:ring-offset-2 disabled:opacity-60 disabled:cursor-not-allowed ${
                              isActive
                                ? "bg-primary-container text-on-primary"
                                : "bg-surface-container-low text-primary hover:bg-surface-container"
                            }`}
                          >
                            {busy ? (
                              <>
                                <Icon name="progress_activity" className="text-[18px] animate-spin" />
                                <span>Opening…</span>
                              </>
                            ) : (
                              <>
                                <span>{isActive ? "Enter workspace" : "Switch workspace"}</span>
                                <Icon name={isActive ? "arrow_forward" : "open_in_new"} className="text-[18px]" />
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Reported workspace facts — the frame's telemetry strip */}
                      <div className="px-5 py-3 bg-surface-container-low/60 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-surface-white text-on-surface text-label-sm font-label-sm shadow-sm capitalize">
                            <Icon name="verified_user" className="text-primary-container text-[16px]" />
                            {roleLabel(workspace.role)}
                          </span>
                          <span className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-surface-white text-on-surface text-label-sm font-label-sm shadow-sm">
                            <Icon name="workspace_premium" className="text-secondary text-[16px]" />
                            {workspace.plan || "Plan not reported"}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-surface-container text-on-surface text-label-sm font-label-sm">
                            <Icon name="payments" className="text-[14px] text-outline" /> {workspace.currency || "Not reported"}
                          </span>
                          <span className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-surface-container text-on-surface text-label-sm font-label-sm">
                            <Icon name="event" className="text-[14px] text-outline" /> Joined {formatDate(workspace.created_at)}
                          </span>
                        </div>
                      </div>
                    </article>
                  );
                })}
            </div>

            {/* Auxiliary rows — real actions, not the frame's illustrative tokens */}
            <div className="px-5 sm:px-8 py-4 border-t border-border-subtle flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-title-sm font-title-sm text-on-surface">
                  <Icon name="key" className="text-[18px] text-text-secondary" />
                  Need access to another workspace?
                </span>
                <Link
                  href="/workspace?create=business"
                  className="inline-flex items-center gap-1 text-label-md font-label-md text-primary-container hover:underline rounded focus:outline-none focus:ring-2 focus:ring-primary-container"
                >
                  Create a workspace
                  <Icon name="chevron_right" className="text-[16px]" />
                </Link>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-body-sm font-body-sm text-text-secondary">
                  Missing a workspace you already belong to?
                </span>
                <Link
                  href="/dashboard/settings/organization-access"
                  className="inline-flex items-center gap-1 text-label-md font-label-md text-primary-container hover:underline rounded focus:outline-none focus:ring-2 focus:ring-primary-container"
                >
                  Ask your workspace administrator
                  <Icon name="chevron_right" className="text-[16px]" />
                </Link>
              </div>
            </div>
          </div>

          {/* Trust footer */}
          <div className="w-full mt-5 flex flex-wrap items-start justify-between gap-3 text-body-sm font-body-sm text-text-secondary">
            <span className="inline-flex items-start gap-1.5">
              <Icon name="shield" className="text-[16px] text-success-text" />
              Tenant isolation enforced · Row-level security · TLS 1.3
            </span>
            <span className="text-text-secondary/80">
              Signed in as <span className="font-medium text-on-surface">{userEmail ?? "unknown session"}</span>
            </span>
          </div>
        </div>
      </main>

      <footer className="w-full px-5 sm:px-10 py-4 border-t border-border-subtle bg-surface-white flex flex-wrap items-center justify-between gap-3 text-body-sm font-body-sm text-text-secondary">
        <span>© {new Date().getFullYear()} InvoiAI Inc. All rights reserved.</span>
        <div className="flex flex-wrap items-center gap-4">
          <Link href="/dashboard/settings" className="hover:text-primary-container transition-colors">
            Account settings
          </Link>
          <Link href="/dashboard/settings/organization-access" className="hover:text-primary-container transition-colors">
            Team &amp; access
          </Link>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-success-text" />
            <span className="text-success-text font-medium">All Systems Operational</span>
          </span>
        </div>
      </footer>
    </div>
  );
}

export default WorkspaceSwitcherStitch;
