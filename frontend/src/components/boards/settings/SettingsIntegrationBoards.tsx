"use client";

/**
 * SET-07 — Accounting integrations (`Settings / Integrations`).
 * SET-07A — Connect accounting company (`Settings / Integrations`).
 * SET-07B — Connection and sync details (`Settings / Integrations`).
 *
 * Approved panels (Premium V3 Screen Review p41 lower, p42):
 *   SET-07: provider read-outs (Connect QuickBooks, other supported ERP, last
 *           sync, connection health) + Connect QuickBooks / View sync details /
 *           Disconnect.
 *   SET-07A: Provider, Company, Access + Continue to provider / Cancel.
 *   SET-07B: Connected company, last successful sync, imported records,
 *           failures + Sync now / Review mapping / Back.
 *
 * Data honesty: the connections contract reports provider, `is_active` and an
 * account name only. It does not report a last-sync timestamp, a realm, or an
 * imported-record count; those read-outs say "Unavailable" instead of a zero.
 * No provider is called from these screens.
 */

import { useState } from "react";
import Link from "next/link";
import { integrationsApi } from "@/api/ap";
import { useIntegrations } from "@/hooks/useAP";
import { useAppStore } from "@/store/useAppStore";
import { readConnections } from "@/lib/integrationsView";
import {
  BoardFooter,
  BoardPage,
  BoardPanel,
  FooterLink,
  FormGrid,
  ReadoutField,
} from "@/components/boards/BoardKit";

export function AccountingIntegrationsBoard() {
  const integrations = useIntegrations();
  const rows = integrations.data;
  const readings = readConnections(Array.isArray(rows) ? rows : null);
  const quickbooks = readings.find((entry) => entry.provider === "quickbooks");
  const others = readings.filter((entry) => entry.provider !== "quickbooks");
  const connected = readings.filter((entry) => entry.state === "connected");

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Accounting integrations</h1>
          <p className="v3-page-sub">Review key metrics and next steps.</p>
        </div>
      </div>

      <BoardPanel label="Accounting connections">
        <FormGrid>
          <ReadoutField
            label="Connect QuickBooks"
            value={
              integrations.isLoading
                ? "Checking connection…"
                : quickbooks?.state === "connected"
                  ? quickbooks.accountName ?? "Connected"
                  : "Not connected"
            }
            note={quickbooks?.accountName ? "Connected company reported by the service" : undefined}
            tone={quickbooks?.state === "connected" ? "positive" : "neutral"}
          />
          <ReadoutField
            label="Other supported ERP"
            value={others.map((entry) => `${entry.label}: ${entry.stateLabel}`).join(" · ") || "Only configured choices"}
            note="Only providers with a returned connection can be shown"
          />
          <ReadoutField
            label="Last sync"
            value="Unavailable until confirmed"
            note="The connections contract carries no last-sync timestamp"
          />
          <ReadoutField
            label="Connection health"
            value={connected.length > 0 ? "Ready" : integrations.isError ? "Unavailable" : "Action required"}
            note={connected.length > 0 ? "At least one provider is connected" : "No active accounting connection"}
            tone={connected.length > 0 ? "positive" : "caution"}
          />
        </FormGrid>
      </BoardPanel>

      <BoardFooter>
        <FooterLink href="/dashboard/settings">Back</FooterLink>
        <button
          type="button"
          className="v3-btn v3-btn--secondary v3-board-footer-btn"
          disabled={connected.length === 0}
          aria-disabled={connected.length === 0}
        >
          Disconnect
        </button>
        <Link href="/dashboard/settings/integrations/connection" className="v3-btn v3-btn--secondary v3-board-footer-btn">
          View sync details
        </Link>
        <a href={integrationsApi.connectQuickBooks()} className="v3-btn v3-btn--primary v3-board-footer-btn">
          Connect QuickBooks
        </a>
      </BoardFooter>
    </BoardPage>
  );
}

export function ConnectAccountingBoard() {
  const workspace = useAppStore((state) => state.activeWorkspace);
  return (
    <BoardPage>
      <BoardPanel className="v3-board-panel--center" label="Connect accounting company">
        <div className="v3-page-head" style={{ paddingTop: 0 }}>
          <div className="v3-page-head-text">
            <h1 className="v3-page-title" id="v3-page-title">Connect accounting company</h1>
            <p className="v3-page-sub">Choose an available action to continue.</p>
          </div>
        </div>
        <div className="v3-board-form-grid v3-board-form-grid--single">
          <ReadoutField label="Provider" value="QuickBooks Online" />
          <ReadoutField label="Company" value={workspace?.name ?? "Active workspace"} />
          <ReadoutField label="Access" value="Read-only reconciliation first" />
        </div>
        <div className="v3-board-dependency" role="status">
          <strong>Provider handshake</strong>
          <span>The connect route opens the provider authorisation page; no connection is assumed until it returns.</span>
        </div>
        <div className="v3-page-footerbar v3-board-footer">
          <Link href="/dashboard/settings/integrations" className="v3-btn v3-btn--secondary v3-board-footer-btn">
            Cancel
          </Link>
          <a href={integrationsApi.connectQuickBooks()} className="v3-btn v3-btn--primary v3-board-footer-btn">
            Continue to provider
          </a>
        </div>
      </BoardPanel>
    </BoardPage>
  );
}

export function ConnectionSyncBoard() {
  const integrations = useIntegrations();
  const rows = integrations.data;
  const readings = readConnections(Array.isArray(rows) ? rows : null);
  const connected = readings.find((entry) => entry.state === "connected") ?? readings[0];
  const [message, setMessage] = useState<string | null>(null);
  const raw = Array.isArray(rows) ? rows.find((entry) => entry.provider === connected?.provider) : undefined;
  const metadata = raw && typeof raw.metadata === "object" && raw.metadata ? raw.metadata : null;
  const lastSync = metadata && typeof metadata.last_sync === "string" ? metadata.last_sync : null;

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Connection and sync details</h1>
          <p className="v3-page-sub">Review the record, related evidence and available actions.</p>
        </div>
      </div>

      <BoardPanel label="Connection details">
        <FormGrid>
          <ReadoutField
            label="Connected company"
            value={connected ? `${connected.label} · ${connected.accountName ?? "account not reported"}` : "No connection reported"}
          />
          <ReadoutField
            label="Last successful sync"
            value={lastSync ?? "Unavailable"}
            note={lastSync ? undefined : "Partial or unknown when the service does not report one"}
          />
          <ReadoutField
            label="Imported records"
            value="Unavailable"
            note="Suppliers / bills / POs / credits counts are shown only when returned"
          />
          <ReadoutField
            label="Failures"
            value={integrations.isError ? "Connection read failed" : "None reported"}
            note="Specific safe recovery status"
          />
        </FormGrid>
        {message ? (
          <p className="v3-board-field-note" role="status" style={{ margin: 0 }}>{message}</p>
        ) : null}
      </BoardPanel>

      <BoardFooter>
        <FooterLink href="/dashboard/settings/integrations">Back</FooterLink>
        <Link href="/dashboard/settings/accounting" className="v3-btn v3-btn--secondary v3-board-footer-btn">
          Review mapping
        </Link>
        <button
          type="button"
          className="v3-btn v3-btn--primary v3-board-footer-btn"
          onClick={() =>
            setMessage(
              connected?.connectionId
                ? "A sync is started from the provider connection; the connections contract does not expose a manual sync endpoint here."
                : "No connection exists to sync.",
            )
          }
        >
          Sync now
        </button>
      </BoardFooter>
    </BoardPage>
  );
}
