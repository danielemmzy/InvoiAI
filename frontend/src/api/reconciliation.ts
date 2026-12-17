import client from "./client";

/**
 * FI-08 — the financial reconciliation inbox.
 *
 * Read-only by contract: there is no mutation here, and the page has no button that resolves a discrepancy.
 * `status: "partial"` means at least one lane's source could not be read; that is passed through to the UI so a
 * failed observation is never rendered as "nothing to see".
 *
 * Two further distinctions are carried deliberately, because collapsing them is how a bounded page becomes a
 * false statement:
 *
 * - `has_more` / `page_complete` — the returned page is not the whole set;
 * - `provider_coverage: "unknown"` — no lane read the provider back, so agreement with provider records is not
 *   established anywhere here.
 */
export type ReconciliationLaneName = "stripe_billing" | "erp" | "ap_payments";

export type DiscrepancyKind =
  | "verified"
  | "missing_evidence"
  | "conflicting"
  | "unresolved_effect"
  | "held_reservation";

export interface ReconciliationItem {
  lane: ReconciliationLaneName;
  item_id: string;
  kind: DiscrepancyKind;
  status?: string | null;
  amount?: string | number | null;
  currency?: string | null;
  provider_account?: string | null;
  evidence_digest?: string | null;
  freshness_seconds?: number | null;
  observed_at?: string | null;
  detail: Record<string, unknown>;
  /** Persistent identity: a digest of (lane, item, kind). Stable across polls. */
  discrepancy_key: string;
}

export interface ReconciliationLane {
  lane: ReconciliationLaneName;
  status: "ok" | "unavailable";
  /** The evidence source the lane was built from (for Stripe: the local effect's organization). */
  coverage?: string | null;
  binding?: string | null;
  source_available?: boolean | null;
  /** No lane performs a provider readback, so this is `unknown` — and is displayed as unknown. */
  provider_coverage?: "unknown" | "complete" | "incomplete" | null;
  provider_watermark?: string | null;
  observed_at?: string | null;
  /** False when the returned page is not the whole set (`has_more`). */
  page_complete?: boolean | null;
  has_more?: boolean | null;
  /** `unavailable` when an aggregate count could not be obtained inside the deadline. */
  counts_status?: "exact" | "unavailable" | null;
  items: number;
  counts: Partial<Record<DiscrepancyKind, number>>;
  reason?: string | null;
}

export interface ReconciliationInbox {
  status: "ok" | "partial" | "unavailable";
  organization: string;
  lane?: ReconciliationLaneName | null;
  limit: number;
  observed_at: string;
  lanes: ReconciliationLane[];
  items: ReconciliationItem[];
  /** All local sources readable **and** no lane page truncated. Provider coverage is separate and unknown. */
  coverage_complete: boolean;
  provider_coverage?: string | null;
  counts_observed_at?: string | null;
  pagination?: Record<string, unknown> | null;
  /** Always false: the inbox observes, it never resolves. */
  auto_resolution: boolean;
}

export const reconciliationApi = {
  inbox: async (
    lane?: ReconciliationLaneName,
    limit = 100,
    cursor?: { after_at?: string; after_id?: string },
  ) =>
    (
      await client.get<ReconciliationInbox>("/ap/reconciliation", {
        params: {
          ...(lane ? { lane } : {}),
          limit,
          ...(cursor?.after_at ? { after_at: cursor.after_at } : {}),
          ...(cursor?.after_id ? { after_id: cursor.after_id } : {}),
        },
      })
    ).data,
  /** Exact lookup by the item's own identity — not a search of the current page. */
  discrepancy: async (lane: ReconciliationLaneName, item: string) =>
    (
      await client.get<{ status: string; item?: ReconciliationItem | null }>(
        `/ap/reconciliation/discrepancies/${item}`,
        { params: { lane, item } },
      )
    ).data,
};
