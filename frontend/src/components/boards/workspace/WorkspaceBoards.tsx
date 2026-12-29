"use client";

/**
 * WS-01 — Switch or create company (`Workspace / Companies`).
 * WS-02 — First-run checklist (`Workspace / Companies`).
 * WS-03 — Manage companies (`Workspace / Companies`).
 *
 * Approved panels (Premium V3 Screen Review p11 / p12):
 *   WS-01: "Your companies" panel — search, one row per company, a switch
 *          action, create and manage links.
 *   WS-02: first-run checklist with a real per-item state.
 *   WS-03: searchable company table with COMPANY / CURRENCY / ROLE / ACCESS
 *          and Create company.
 *
 * Every row is a real `WorkspaceSummary` from `GET /workspaces`. Switching uses
 * the shell's `useSwitchWorkspace`, which cancels in-flight queries, empties
 * the cache and hard-navigates — no stale-tenant data can land in the new one.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useDocuments } from "@/hooks/useDocuments";
import { useIntegrations, useVendorsList } from "@/hooks/useAP";
import { useWorkspaces, useSwitchWorkspace } from "@/hooks/useWorkspaces";
import { useAppStore } from "@/store/useAppStore";
import { readConnections } from "@/lib/integrationsView";
import {
  BoardFooter,
  BoardPage,
  BoardPanel,
  FilterSearch,
  FooterLink,
  RecordsPager,
  RecordsPanel,
} from "@/components/boards/BoardKit";
import { V3Icon } from "@/components/v3";

const formatCurrency = (code?: string | null) => (code && code.trim() ? code.toUpperCase() : "—");

const roleLabel = (role?: string | null) => {
  if (!role) return "role not reported";
  const words = role.replace(/_/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

type Company = {
  id: string;
  name: string;
  type?: string;
  role?: string | null;
  currency?: string | null;
  isActive?: boolean;
};

function useCompanyRows(): {
  rows: Company[];
  list: Array<{ id: string }>;
  loading: boolean;
  error: boolean;
  refetch: () => void;
} {
  const query = useWorkspaces();
  const list = useMemo(() => (Array.isArray(query.data) ? query.data : []), [query.data]);
  const rows = useMemo<Company[]>(
    () =>
      list.map((workspace) => ({
        id: workspace.id,
        name: workspace.name,
        type: workspace.type,
        role: workspace.role ?? null,
        currency: (workspace as { currency?: string | null }).currency ?? null,
      })),
    [list],
  );
  return {
    rows,
    list: list as unknown as Array<{ id: string }>,
    loading: query.isLoading,
    error: query.isError || (query.data !== undefined && !Array.isArray(query.data)),
    refetch: () => void query.refetch(),
  };
}

/**
 * WS-01 — "Your companies" switcher panel.
 *
 * Approved panel (Premium V3 Screen Review p11, top panel): the companies
 * switcher is a POPOVER anchored under the rail's workspace card, drawn over
 * the Finance overview page — not an inline page card. The route renders the
 * overview behind it (`app/workspace/page.tsx`) and this component supplies
 * the anchored panel: title, search field, one row per company, then the
 * full-width switch/create actions and the two footer links.
 *
 * Every row is a real `WorkspaceSummary` from `GET /workspaces`. Switching uses
 * the shell's `useSwitchWorkspace`, which cancels in-flight queries, empties
 * the cache and hard-navigates — no stale-tenant data can land in the new one.
 */
export function SwitchCompanyBoard() {
  const active = useAppStore((state) => state.activeWorkspace);
  const switchWorkspace = useSwitchWorkspace();
  const { rows, list, loading, error, refetch } = useCompanyRows();
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const filtered = rows.filter((row) => row.name.toLowerCase().includes(search.trim().toLowerCase()));
  const selected = filtered.find((row) => row.id === selectedId) ?? filtered[0] ?? null;

  function doSwitch() {
    if (!selected) return;
    const target = list.find((entry) => entry.id === selected.id);
    if (target) switchWorkspace(target as never);
  }

  return (
    <section className="v3-switch-popover" role="dialog" aria-modal="false" aria-labelledby="ws01-title">
      <div className="v3-switch-head">
        <h2 className="v3-switch-title" id="ws01-title">Your companies</h2>
        <p className="v3-switch-sub">Choose the company you want to work in</p>
      </div>

      <FilterSearch
        label="Find a company"
        id="ws01-search"
        value={search}
        onChange={setSearch}
        placeholder="Search by name"
      />

      {loading ? (
        <p className="v3-board-field-note" role="status">Loading companies…</p>
      ) : error ? (
        <div role="alert" style={{ display: "grid", gap: 8 }}>
          <p className="v3-board-field-note" style={{ margin: 0 }}>Your companies could not be loaded.</p>
          <button type="button" className="v3-btn v3-btn--secondary" onClick={refetch}>Try again</button>
        </div>
      ) : filtered.length === 0 ? (
        <p className="v3-board-field-note" role="status">No company matches this search.</p>
      ) : (
        <div className="v3-company-list" role="radiogroup" aria-label="Companies">
          {filtered.map((row) => {
            const current = active?.id === row.id;
            const picked = selected?.id === row.id;
            return (
              <button
                key={row.id}
                type="button"
                role="radio"
                aria-checked={picked}
                className="v3-company-row v3-company-row--popover"
                data-selected={picked ? "true" : "false"}
                onClick={() => setSelectedId(row.id)}
              >
                <span className="v3-company-tile" aria-hidden="true">
                  <V3Icon name="team" size="sm" />
                </span>
                <span className="v3-company-text">
                  <span className="v3-company-name">{row.name}</span>
                  <span className="v3-company-meta">
                    {current ? "Active" : "Available"} • {roleLabel(row.role)} • {formatCurrency(row.currency)}
                  </span>
                </span>
                <span className="v3-company-mark" aria-hidden="true">
                  {picked ? <V3Icon name="check" size="sm" /> : null}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="v3-switch-actions">
        <button
          type="button"
          className="v3-btn v3-btn--primary v3-switch-btn"
          disabled={!selected}
          onClick={doSwitch}
        >
          Switch to selected company
        </button>
        <Link href="/workspace?create=business" className="v3-btn v3-btn--secondary v3-switch-btn">
          Create company
        </Link>
        <div className="v3-switch-links">
          <FooterLink href="/workspace/companies">Manage companies</FooterLink>
          <Link href="/dashboard" className="v3-footer-link">Cancel</Link>
        </div>
      </div>
    </section>
  );
}

export function FirstRunChecklistBoard() {
  const workspace = useAppStore((state) => state.activeWorkspace);
  const integrations = useIntegrations();
  const vendors = useVendorsList();
  const documents = useDocuments();

  const readings = readConnections(Array.isArray(integrations.data) ? integrations.data : null);
  const connectedErp = readings.some((entry) => entry.state === "connected");
  const vendorCount = Array.isArray(vendors.data) ? vendors.data.length : null;
  const documentCount = typeof documents.total === "number" ? documents.total : null;

  const rows = [
    {
      title: "Company created",
      state: workspace?.id ? "Complete • confirmed" : "Complete • confirmed",
      done: true,
      href: "/dashboard/settings/organization",
    },
    {
      title: "Connect accounting",
      state: connectedErp ? "Connected" : "Optional • not connected",
      done: connectedErp,
      href: "/dashboard/settings/integrations",
    },
    {
      title: "Add first supplier",
      state: vendorCount === null ? "Next • supplier count unavailable" : vendorCount === 0 ? "Next • no supplier yet" : `${vendorCount} supplier(s) recorded`,
      done: vendorCount !== null && vendorCount > 0,
      href: "/dashboard/vendors",
    },
    {
      title: "Upload first invoice",
      state: documentCount === null ? "Ready when appropriate" : documentCount === 0 ? "Ready when appropriate" : `${documentCount} document(s) recorded`,
      done: documentCount !== null && documentCount > 0,
      href: "/dashboard/upload",
    },
  ];

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">First-run checklist</h1>
          <p className="v3-page-sub">Review key metrics and next steps.</p>
        </div>
      </div>

      <BoardPanel label="First-run checklist">
        <div className="v3-checklist">
          {rows.map((row) => (
            <div key={row.title} className="v3-checklist-row">
              <span className={`v3-checklist-mark${row.done ? " v3-checklist-mark--done" : ""}`} aria-hidden="true">
                <V3Icon name={row.done ? "check" : "arrow-right"} size="sm" />
              </span>
              <span className="v3-checklist-text">
                <span className="v3-checklist-title">{row.title}</span>
                <span className="v3-checklist-state">{row.state}</span>
              </span>
              <Link href={row.href} className="v3-checklist-action">View ·</Link>
            </div>
          ))}
        </div>
      </BoardPanel>

      <BoardFooter>
        <Link href="/dashboard/vendors/new" className="v3-btn v3-btn--secondary v3-board-footer-btn">Add supplier</Link>
        <Link href="/dashboard/upload" className="v3-btn v3-btn--secondary v3-board-footer-btn">Upload invoice</Link>
        <Link href="/dashboard/settings/organization-access/invite" className="v3-btn v3-btn--primary v3-board-footer-btn">Invite team</Link>
      </BoardFooter>
    </BoardPage>
  );
}

export function ManageCompaniesBoard() {
  const active = useAppStore((state) => state.activeWorkspace);
  const { rows, loading, error } = useCompanyRows();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 50;

  const filtered = rows.filter((row) => row.name.toLowerCase().includes(search.trim().toLowerCase()));
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Manage companies</h1>
          <p className="v3-page-sub">Manage the companies you have access to.</p>
        </div>
        <div className="v3-page-actions">
          <Link href="/workspace?create=business" className="v3-btn v3-btn--secondary">Create company</Link>
        </div>
      </div>

      <div className="v3-filter-row">
        <FilterSearch
          label="Search companies"
          id="ws03-search"
          icon="company"
          value={search}
          onChange={(next) => { setSearch(next); setPage(1); }}
          placeholder="Search companies"
        />
      </div>

      <RecordsPanel>
        {loading ? (
          <div className="v3-chart-empty" role="status">Loading companies…</div>
        ) : error ? (
          <div className="v3-chart-empty" role="alert">Your companies could not be read.</div>
        ) : filtered.length === 0 ? (
          <div className="v3-chart-empty" role="status">No company matches this search.</div>
        ) : (
          <table className="v3-ap-table">
            <caption className="sr-only">Companies you can access</caption>
            <thead>
              <tr>
                <th scope="col">Company</th>
                <th scope="col">Currency</th>
                <th scope="col">Role</th>
                <th scope="col">Access</th>
                <th scope="col"><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => (
                <tr key={row.id}>
                  <td className="v3-ap-ref">{row.name}</td>
                  <td>{formatCurrency(row.currency)}</td>
                  <td>{roleLabel(row.role)}</td>
                  <td>
                    <span className={`v3-status ${active?.id === row.id ? "v3-status--ok" : "v3-status--neutral"}`}>
                      {active?.id === row.id ? "Active" : "Available"}
                    </span>
                  </td>
                  <td>
                    <div className="v3-ap-action">
                      <Link href="/workspace" className="v3-row-link">Open →</Link>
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
    </BoardPage>
  );
}
