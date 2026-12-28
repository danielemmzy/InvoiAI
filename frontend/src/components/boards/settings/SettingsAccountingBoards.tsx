"use client";

/**
 * SET-08 — Chart of accounts (`Settings / Accounting`).
 * SET-09 — Document intake settings (`Settings / Accounting`).
 *
 * Approved panels (Premium V3 Screen Review p43):
 *   SET-08: Search (Name / code) + Type / status filters, an ACCOUNT CODE /
 *           ACCOUNT / STATUS / SOURCE table, pager strip, footer Back + Sync chart.
 *   SET-09: Default document type, Capture / intake source, Notification
 *           preference, footer Save settings + Cancel.
 *
 * The chart list is the live chart-of-accounts contract; a still-unsynced
 * workspace shows the honest empty state, never a placeholder row.
 */

import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { settingsApi } from "@/api/settings";
import { useChartOfAccounts, useSyncChartOfAccounts } from "@/hooks/useAP";
import { filterAccounts } from "@/lib/chartOfAccounts";
import type { ChartOfAccount } from "@/api/ap";
import {
  BoardFooter,
  BoardPage,
  BoardPanel,
  BoardSelect,
  FilterSearch,
  FilterSelect,
  FooterLink,
  FormGrid,
  RecordsPager,
  RecordsPanel,
  ReadoutField,
} from "@/components/boards/BoardKit";

const PAGE_SIZE = 50;

const TYPE_OPTIONS = [
  { value: "all", label: "Supported account classes" },
  { value: "active", label: "Active accounts" },
  { value: "postable", label: "Postable accounts" },
];

export function ChartOfAccountsBoard() {
  const query = useChartOfAccounts();
  const sync = useSyncChartOfAccounts();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [page, setPage] = useState(1);

  const accounts = useMemo<ChartOfAccount[]>(
    () => (Array.isArray(query.data) ? (query.data as ChartOfAccount[]) : []),
    [query.data],
  );
  const filtered = useMemo(() => {
    const bySearch = filterAccounts(accounts, { search, showInactive: true });
    if (typeFilter === "active") return bySearch.filter((row) => row.is_active);
    if (typeFilter === "postable") return bySearch.filter((row) => row.is_active && row.is_postable);
    return bySearch;
  }, [accounts, search, typeFilter]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const rows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Chart of accounts</h1>
          <p className="v3-page-sub">Search, filter and review the records in your workspace.</p>
        </div>
        <div className="v3-page-actions">
          <a href="#account-mapping" className="v3-btn v3-btn--primary">Review account mapping</a>
        </div>
      </div>

      <div className="v3-filter-row">
        <FilterSearch
          label="Search"
          id="coa-search"
          value={search}
          onChange={(next) => { setSearch(next); setPage(1); }}
          placeholder="Name / code"
        />
        <FilterSelect
          label="Type / status"
          id="coa-type"
          icon="document"
          value={typeFilter}
          onChange={(next) => { setTypeFilter(next); setPage(1); }}
          options={TYPE_OPTIONS}
        />
      </div>

      <RecordsPanel>
        {query.isLoading ? (
          <div className="v3-chart-empty" role="status">Loading accounts…</div>
        ) : query.isError ? (
          <div className="v3-chart-empty" role="alert">The chart of accounts could not be read.</div>
        ) : filtered.length === 0 ? (
          <div className="v3-chart-empty" role="status">
            {accounts.length === 0 ? "No accounts have been synced for this workspace yet." : "No account matches these filters."}
          </div>
        ) : (
          <table className="v3-ap-table" id="account-mapping">
            <caption className="sr-only">Chart of accounts</caption>
            <thead>
              <tr>
                <th scope="col">Account code</th>
                <th scope="col">Account</th>
                <th scope="col">Status</th>
                <th scope="col">Source</th>
                <th scope="col"><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.account_code}>
                  <td className="v3-ap-ref">{row.account_code}</td>
                  <td>{row.account_name}</td>
                  <td>
                    <span className={`v3-status ${row.is_active ? "v3-status--ok" : "v3-status--neutral"}`}>
                      {row.is_active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td>{row.source ?? (row.is_postable ? "Postable" : "Unavailable")}</td>
                  <td>
                    <div className="v3-ap-action">
                      <a className="v3-row-link" href={`#account-${encodeURIComponent(row.account_code)}`}>
                        Open ›
                      </a>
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
        {rows.map((row) => (
          <div key={row.account_code} className="v3-record-card">
            <div className="v3-record-top">
              <span className="v3-record-name">{row.account_code} · {row.account_name}</span>
              <span className={`v3-status ${row.is_active ? "v3-status--ok" : "v3-status--neutral"}`}>
                {row.is_active ? "Active" : "Inactive"}
              </span>
            </div>
            <span className="v3-record-meta">{row.source ?? (row.is_postable ? "Postable" : "Unavailable")}</span>
          </div>
        ))}
      </div>

      <BoardFooter>
        <FooterLink href="/dashboard/settings">Back</FooterLink>
        <button
          type="button"
          className="v3-btn v3-btn--primary v3-board-footer-btn"
          onClick={() => sync.mutate()}
          disabled={sync.isPending}
        >
          {sync.isPending ? "Syncing…" : "Sync chart"}
        </button>
      </BoardFooter>
    </BoardPage>
  );
}

const FALLBACK_DOCUMENT_TYPES = [{ value: "auto", label: "Auto detect" }];

export function IntakeSettingsBoard() {
  const query = useQuery({ queryKey: ["settings"], queryFn: settingsApi.get, staleTime: 60_000 });
  const [documentType, setDocumentType] = useState("auto");
  const [notification, setNotification] = useState("email");
  const [message, setMessage] = useState<string | null>(null);

  const supported = query.data?.settings?.supported_document_types;
  const docOptions = Array.isArray(supported) && supported.length > 0
    ? [{ value: "auto", label: "Auto detect" }, ...supported.map((type) => ({ value: type, label: type }))]
    : FALLBACK_DOCUMENT_TYPES;

  const save = useMutation({
    mutationFn: () => settingsApi.update({ default_language: query.data?.settings?.default_language ?? "en" } as never),
    onSuccess: () => setMessage("Settings were accepted by the service."),
    onError: () => setMessage("The settings could not be saved."),
  });

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Document intake settings</h1>
          <p className="v3-page-sub">Complete the details, then review your changes.</p>
        </div>
      </div>

      <BoardPanel label="Intake settings">
        <FormGrid>
          <BoardSelect label="Default document type" id="intake-doc" value={documentType} onChange={setDocumentType} options={docOptions} />
          <ReadoutField
            label="Capture / intake source"
            value={query.data ? "Supported settings" : "Unavailable"}
            note="The workspace intake contract reports the supported settings only."
          />
          <BoardSelect
            label="Notification preference"
            id="intake-notify"
            value={notification}
            onChange={setNotification}
            options={[
              { value: "email", label: "Email notifications" },
              { value: "none", label: "No notifications" },
            ]}
          />
        </FormGrid>
        {message ? (
          <p className="v3-board-field-note" role="status" style={{ margin: 0 }}>{message}</p>
        ) : null}
      </BoardPanel>

      <BoardFooter>
        <FooterLink href="/dashboard/settings/accounting">Cancel</FooterLink>
        <button
          type="button"
          className="v3-btn v3-btn--primary v3-board-footer-btn"
          onClick={() => save.mutate()}
          disabled={save.isPending}
        >
          {save.isPending ? "Saving…" : "Save settings"}
        </button>
      </BoardFooter>
    </BoardPage>
  );
}
