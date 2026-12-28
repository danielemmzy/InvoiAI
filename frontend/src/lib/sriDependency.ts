/**
 * SRI dependency register — the one place the Batch 2 boards record what they
 * need from the backend and who owns it.
 *
 * Ten of the fourteen reconciliation boards read the mounted read contract and
 * are fully live. The remaining capability depends on the frozen but **not yet
 * mounted** durable tracking contract (`/api/v2/ap/reconciliation/tracking/**`
 * and `/workspace/**`, delivered in
 * `contracts/sri-functional-acceptance-20261226/`), and the typed reconciliation
 * import (SRI-11) has no frozen route at all.
 *
 * A board whose contract is absent renders its dependency-ready state: the
 * composition of the approved board, an explicit label, and the exact contract it
 * needs. It never invents a production endpoint, a lifecycle state or a success
 * response.
 */

export type DependencyOwner = "Hermes" | "Freebuff" | "OpenCode" | "FreePi 1" | "Kevin";

export type DependencyStatus = "mounted" | "frozen_not_mounted" | "absent";

export interface BoardDependency {
  board: string;
  title: string;
  /** The exact contract the board needs. */
  contract: string;
  /** `METHOD path` — the frozen shape, never a guess. */
  operations: string[];
  owner: DependencyOwner;
  status: DependencyStatus;
  /** What the board shows while it waits. */
  dependencyReady: string;
}

/** The read contract that is mounted today (13 routes, read-only). */
const READ_CONTRACT = "GET /api/v2/ap/reconciliation/** (read contract v1, mounted)";

export const SRI_DEPENDENCY_REGISTER: BoardDependency[] = [
  {
    board: "SRI-01",
    title: "Supplier reconciliation overview",
    contract: "ap.reconciliation.read.v1",
    operations: ["GET /api/v2/ap/reconciliation/overview"],
    owner: "Hermes",
    status: "mounted",
    dependencyReady: "Six per-currency exposure cards from the overview read; no total is ever formed.",
  },
  {
    board: "SRI-01Q",
    title: "All reconciliation cases",
    contract: "ap.reconciliation.read.v1",
    operations: ["GET /api/v2/ap/reconciliation/cases", "GET /api/v2/ap/reconciliation/cases/{case_id}"],
    owner: "Hermes",
    status: "mounted",
    dependencyReady: "Computed case list and case detail read; review validation does not persist.",
  },
  {
    board: "SRI-02",
    title: "Advances & pro forma requests",
    contract: "ap.reconciliation.read.v1",
    operations: ["GET /api/v2/ap/reconciliation/cases?workflow=supplier_advances"],
    owner: "Hermes",
    status: "mounted",
    dependencyReady: "Requested deposit, recorded advance and final bill are read as separate buckets.",
  },
  {
    board: "SRI-02R",
    title: "Review deposit request / record advance",
    contract: "ap.reconciliation.tracking.v1",
    operations: [
      "POST /api/v2/ap/reconciliation/tracking/cases/{case_id}/reviews",
      "POST /api/v2/ap/reconciliation/tracking/cases/{case_id}/refresh",
      "GET /api/v2/ap/reconciliation/workspace/cases/{case_id}",
    ],
    owner: "Freebuff",
    status: "frozen_not_mounted",
    dependencyReady: "The review form is composed and disabled; saving needs the tracking contract.",
  },
  {
    board: "SRI-03",
    title: "Advance allocation case",
    contract: "ap.reconciliation.tracking.v1",
    operations: [
      "GET /api/v2/ap/reconciliation/workspace/cases/{case_id}/allocations",
      "POST /api/v2/ap/reconciliation/tracking/cases/{case_id}/allocations",
      "POST /api/v2/ap/reconciliation/tracking/cases/{case_id}/allocation-reversals",
    ],
    owner: "Freebuff",
    status: "frozen_not_mounted",
    dependencyReady: "Exact allocation arithmetic from the read evidence; applying it needs the tracking contract.",
  },
  {
    board: "SRI-04",
    title: "Expected credits & refunds",
    contract: "ap.reconciliation.tracking.v1",
    operations: ["GET /api/v2/ap/reconciliation/workspace/cases/{case_id}", "GET /api/v2/ap/reconciliation/statements"],
    owner: "Freebuff",
    status: "frozen_not_mounted",
    dependencyReady: "Booked credits are live; the expected-credit and refund list is an explicit unavailable state.",
  },
  {
    board: "SRI-05A",
    title: "Record a supplier claim",
    contract: "ap.reconciliation.tracking.v1",
    operations: ["POST /api/v2/ap/reconciliation/tracking/cases/{case_id}/claims"],
    owner: "Freebuff",
    status: "frozen_not_mounted",
    dependencyReady: "The claim form is composed and refused: no claim is created without the tracking contract.",
  },
  {
    board: "SRI-05",
    title: "Expected credit / refund case",
    contract: "ap.reconciliation.tracking.v1",
    operations: [
      "POST /api/v2/ap/reconciliation/tracking/cases/{case_id}/claim-events",
      "POST /api/v2/ap/reconciliation/tracking/cases/{case_id}/claim-lifecycle",
    ],
    owner: "Freebuff",
    status: "frozen_not_mounted",
    dependencyReady: "Claim, supplier response and actual note are drawn from the fixture labelled synthetic.",
  },
  {
    board: "SRI-06",
    title: "Delivery versus invoicing",
    contract: "ap.reconciliation.read.v1",
    operations: ["GET /api/v2/ap/reconciliation/overview", "GET /api/v2/ap/reconciliation/cases?workflow=delivery_vs_invoice"],
    owner: "OpenCode",
    status: "mounted",
    dependencyReady: "GRNI, INR and open commitments as three separate non-additive measures.",
  },
  {
    board: "SRI-07",
    title: "Delivery / invoice discrepancy case",
    contract: "ap.reconciliation.tracking.v1",
    operations: [
      "GET /api/v2/ap/reconciliation/tracking/cases/{case_id}/delivery",
      "POST /api/v2/ap/reconciliation/tracking/cases/{case_id}/evidence-links",
    ],
    owner: "OpenCode",
    status: "frozen_not_mounted",
    dependencyReady: "The discrepancy evidence is live; linking a bill or marking awaited needs the tracking contract.",
  },
  {
    board: "SRI-08",
    title: "Supplier statements",
    contract: "ap.reconciliation.tracking.v1",
    operations: [
      "GET /api/v2/ap/reconciliation/statements",
      "POST /api/v2/ap/reconciliation/tracking/statements",
      "GET /api/v2/ap/reconciliation/workspace/cases/{case_id}/statements",
    ],
    owner: "OpenCode",
    status: "frozen_not_mounted",
    dependencyReady: "The read reports `unavailable`; the statement list stays an explicit unavailable state.",
  },
  {
    board: "SRI-09",
    title: "Statement comparison case",
    contract: "ap.reconciliation.tracking.v1",
    operations: [
      "POST /api/v2/ap/reconciliation/tracking/cases/{case_id}/statement-comparisons",
      "POST /api/v2/ap/reconciliation/tracking/cases/{case_id}/statement-resolutions",
      "GET /api/v2/ap/reconciliation/workspace/cases/{case_id}/statements/{statement_id}/lines",
    ],
    owner: "OpenCode",
    status: "frozen_not_mounted",
    dependencyReady: "Line comparison arithmetic is composed from the fixture labelled synthetic.",
  },
  {
    board: "SRI-10",
    title: "Month-end close checklist",
    contract: "ap.reconciliation.read.v1",
    operations: [
      "GET /api/v2/ap/reconciliation/close-checklist",
      "GET /api/v2/ap/reconciliation/close-export",
      "POST /api/v2/ap/reconciliation/tracking/cases/{case_id}/close-evidence",
    ],
    owner: "OpenCode",
    status: "frozen_not_mounted",
    dependencyReady: "The checklist and the export are live; marking the checklist reviewed needs the tracking contract.",
  },
  {
    board: "SRI-11",
    title: "Import reconciliation evidence",
    contract: "ap.reconciliation.import.v1 (no frozen route)",
    operations: [
      "POST /api/v2/ap/reconciliation/import (proposed — no frozen route exists)",
      "POST /api/v2/documents/upload (mounted, AP intake)",
    ],
    owner: "Hermes",
    status: "absent",
    dependencyReady: "The typed import is composed and refused: no route exists to import reconciliation evidence by type.",
  },
];

export function dependencyFor(board: string): BoardDependency | null {
  return SRI_DEPENDENCY_REGISTER.find((entry) => entry.board === board) ?? null;
}

export function boardsWaitingOn(owner: DependencyOwner): BoardDependency[] {
  return SRI_DEPENDENCY_REGISTER.filter((entry) => entry.owner === owner && entry.status !== "mounted");
}

export function dependencySummary(): { mounted: number; waiting: number } {
  const mounted = SRI_DEPENDENCY_REGISTER.filter((entry) => entry.status === "mounted").length;
  return { mounted, waiting: SRI_DEPENDENCY_REGISTER.length - mounted };
}

/** The sentence a board prints when the contract it needs is not mounted. */
export function dependencyNotice(board: string): string {
  const entry = dependencyFor(board);
  if (!entry) return "No reconciliation contract is registered for this board.";
  if (entry.status === "mounted") return "";
  const owner = entry.owner;
  const status =
    entry.status === "frozen_not_mounted"
      ? "The contract is frozen but not mounted on the running service."
      : "No contract exists for this capability yet.";
  return `${status} Owner: ${owner}. Nothing on this screen is written, applied or closed.`;
}

export { READ_CONTRACT };
