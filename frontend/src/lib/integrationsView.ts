/**
 * Integrations — provider capability and connection truth.
 *
 * The connections contract reports a provider, an `is_active` flag and an
 * account name. It does not report an OAuth expiry, a pending handshake or a
 * last-sync failure, so none of those may be drawn as if it had been reported.
 * The six states the screens distinguish are therefore split into the ones the
 * contract can support and the ones it cannot:
 *
 * | state | supported |
 * |---|---|
 * | connected, disconnected, unavailable (no connection row) | yes |
 * | expired, pending, failed | not reported |
 *
 * No provider is called from this module or from the screens that use it.
 *
 * Pure module: no requests, no React.
 */

export const INTEGRATION_PROVIDERS = ["quickbooks", "xero", "sage"] as const;
export type IntegrationProviderId = (typeof INTEGRATION_PROVIDERS)[number];

export const PROVIDER_LABEL: Record<IntegrationProviderId, string> = {
  quickbooks: "QuickBooks Online",
  xero: "Xero",
  sage: "Sage",
};

export type ConnectionState =
  | "connected"
  | "disconnected"
  | "unavailable"
  | "expired"
  | "pending"
  | "failed";

/** True when the connection contract can actually establish this state. */
export const CONNECTION_STATE_SUPPORTED: Record<ConnectionState, boolean> = {
  connected: true,
  disconnected: true,
  // A provider with no connection row for this workspace.
  unavailable: true,
  // The contract carries no expiry, handshake or failure field.
  expired: false,
  pending: false,
  failed: false,
};

export const CONNECTION_STATE_LABEL: Record<ConnectionState, string> = {
  connected: "Connected",
  disconnected: "Disconnected",
  unavailable: "Not connected",
  expired: "Authorisation expired",
  pending: "Connection pending",
  failed: "Last sync failed",
};

export interface ConnectionReading {
  provider: IntegrationProviderId;
  label: string;
  state: ConnectionState;
  stateLabel: string;
  /** The provider account name, or `null` when the contract did not report one. */
  accountName: string | null;
  /** The connection id when one exists. */
  connectionId: string | null;
  /** Stated on every reading: no state here claims a live provider read. */
  liveProvider: false;
}

export interface ConnectionRow {
  id?: string | null;
  provider?: string | null;
  is_active?: boolean | null;
  account_name?: string | null;
}

/**
 * Read the connections list into one reading per provider.
 *
 * A provider with no row is `unavailable`. A row whose `is_active` is missing is
 * not read as connected: it has no supported state, so it is reported as
 * unavailable with the reason.
 */
export function readConnections(rows: readonly ConnectionRow[] | null | undefined): ConnectionReading[] {
  const list = Array.isArray(rows) ? rows : [];
  return INTEGRATION_PROVIDERS.map((provider) => {
    const row = list.find((entry) => entry && entry.provider === provider);
    if (!row) {
      return {
        provider,
        label: PROVIDER_LABEL[provider],
        state: "unavailable" as const,
        stateLabel: CONNECTION_STATE_LABEL.unavailable,
        accountName: null,
        connectionId: null,
        liveProvider: false as const,
      };
    }
    const state: ConnectionState =
      row.is_active === true ? "connected" : row.is_active === false ? "disconnected" : "unavailable";
    return {
      provider,
      label: PROVIDER_LABEL[provider],
      state,
      stateLabel: CONNECTION_STATE_LABEL[state],
      accountName: typeof row.account_name === "string" && row.account_name.trim() ? row.account_name.trim() : null,
      connectionId: typeof row.id === "string" && row.id.trim() ? row.id.trim() : null,
      liveProvider: false as const,
    };
  });
}

/** The states this build cannot establish, so no screen offers them. */
export function unsupportedStates(): ConnectionState[] {
  return (Object.keys(CONNECTION_STATE_SUPPORTED) as ConnectionState[]).filter((s) => !CONNECTION_STATE_SUPPORTED[s]);
}

/**
 * A connection state the contract cannot report is never rendered as if it had
 * been observed. This is the wording a screen uses instead.
 */
export function unsupportedStateNote(state: ConnectionState): string {
  if (CONNECTION_STATE_SUPPORTED[state]) return "";
  return `${CONNECTION_STATE_LABEL[state]} is not reported by the connections service.`;
}

/** Suppliers sync is a real supported action; it still never runs on its own. */
export function supportsSupplierSync(provider: IntegrationProviderId): boolean {
  // The sync route exists for every listed provider; it is an explicit user
  // action and is never triggered automatically by a screen mount.
  return INTEGRATION_PROVIDERS.includes(provider);
}

/** Nothing in this family opens a live provider connection or purchases one. */
export const INTEGRATION_ACTION_POLICY = {
  liveProviderCalls: false,
  automaticSync: false,
  purchases: false,
} as const;
