/**
 * Batch hand-off outcome rules.
 *
 * The AP hand-off (`POST /ap/documents/{id}/prepare`) is a consequential mutation, so the batch
 * console must tell these situations apart before it offers any retry:
 *
 * - `confirmed`    — the document is in AP matching: the prepare step reported its fields present
 *                    (`ready: true`), or the authoritative AP status read shows the AP workflow
 *                    owns the document. Never replayed.
 * - `queued`       — the endpoint accepted the document and queued AP extraction (`queued: true`).
 *                    Real progress, not admission, and not replayable while it runs.
 * - `not_admitted` — the authoritative read proves the document is not in the AP workflow. It is the
 *                    only readback state that unlocks a retry.
 * - `refused`      — the endpoint answered with a status the contract defines as "nothing was
 *                    applied" (see `REFUSAL_STATUSES`). Safe to replay.
 * - `uncertain`    — no response arrived, the server errored after possibly applying the request, or
 *                    the readback could not settle it. Held, never replayed automatically.
 *
 * Kevin's Batch U finding, closed here: a successful `GET /ap/documents/{id}/status` is *not* proof
 * of admission. `interpretApAdmission` reads the AP fields the backend reports and answers
 * `unknown` when the payload settles neither question — an unknown read never promotes a held
 * attempt to success and never unlocks a retry.
 */

export type HandoffOutcome = "confirmed" | "queued" | "not_admitted" | "refused" | "uncertain";

/**
 * The HTTP statuses the AP contract uses for a request that applied nothing.
 *
 * `prepare` raises 404 (document not found), 409 (not an invoice) and 422 (validation), and the BFF
 * answers 400/401/403/405/415 for requests that never reached the mutation. Other 4xx statuses —
 * 408 (timeout), 425, 429 (rate limited) — are not proof that nothing was applied, so they stay
 * uncertain. A blanket "any 4xx is a refusal" would be a claim the contract does not make.
 */
const REFUSAL_STATUSES: ReadonlySet<number> = new Set([400, 401, 403, 404, 405, 409, 415, 422]);

/** Classifies a failed `prepare` call. Only a documented refusal is replayable. */
export function classifyHandoffError(
  error: unknown,
): Extract<HandoffOutcome, "refused" | "uncertain"> {
  const status = (error as { response?: { status?: number } } | null | undefined)?.response?.status;
  if (typeof status === "number" && REFUSAL_STATUSES.has(status)) return "refused";
  return "uncertain";
}

/**
 * The AP statuses the backend can report (`backend/app/core/enum/ap.py` `InvoiceAPStatus`).
 * A document carrying one of these is inside the AP workflow.
 */
export const KNOWN_AP_STATUSES: ReadonlySet<string> = new Set([
  "received",
  "extracting",
  "validating",
  "matching",
  "coding",
  "awaiting_approval",
  "approved",
  "syncing_to_erp",
  "payment_ready",
  "paid",
  "reconciled",
  "match_exception",
  "coding_exception",
  "rejected",
  "on_hold",
]);

export type PrepareVerdict = "confirmed" | "queued" | "needs_readback" | "unknown";

/**
 * Reads the `prepare` response body. The status code alone (202) proves nothing: the body states
 * whether the fields were already present (`ready`), whether AP extraction was queued (`queued`),
 * or whether nothing was queued and only the status read can say what the server now holds.
 */
export function interpretPrepareResponse(body: unknown): PrepareVerdict {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "unknown";
  const payload = body as { ready?: unknown; queued?: unknown };
  // A body that itself reports the AP workflow owns the document is the strongest answer.
  if (interpretApAdmission(payload).state === "confirmed") return "confirmed";
  if (payload.ready === true) return "confirmed";
  if (payload.queued === true) return "queued";
  if (payload.ready === false && payload.queued === false) return "needs_readback";
  return "unknown";
}

export type AdmissionVerdict =
  | { state: "confirmed"; evidence: string }
  | { state: "not_admitted"; evidence: string }
  | { state: "unknown"; reason: "unreadable_payload" | "inconclusive_readback" };

/**
 * Interprets `GET /ap/documents/{id}/status`.
 *
 * `confirmed`     — the AP workflow owns the document: `ap_enabled` is true, a known AP status is
 *                   reported, or AP preparation/extraction is queued (`ap_*` processing step).
 * `not_admitted`  — the read explicitly reports the document is not AP-enabled and carries no AP
 *                   status and no AP step.
 * `unknown`       — the read answered, but settles neither question (or is not a status object).
 *                   Never treated as success and never unlocks a retry.
 */
export function interpretApAdmission(status: unknown): AdmissionVerdict {
  if (!status || typeof status !== "object" || Array.isArray(status)) {
    return { state: "unknown", reason: "unreadable_payload" };
  }
  const row = status as Record<string, unknown>;
  const text = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim().toLowerCase() : null;

  const apStatus = text(row.ap_status);
  const step = text(row.processing_step);

  if (row.ap_enabled === true) {
    return { state: "confirmed", evidence: apStatus ? `ap_enabled, ap_status=${apStatus}` : "ap_enabled" };
  }
  if (apStatus && KNOWN_AP_STATUSES.has(apStatus)) {
    return { state: "confirmed", evidence: `ap_status=${apStatus}` };
  }
  if (step && step.startsWith("ap_")) {
    return { state: "confirmed", evidence: `processing_step=${step}` };
  }
  if (apStatus) {
    // The backend reported an AP status this build does not know. Not safe to call that "never
    // admitted", and not safe to call it confirmed either.
    return { state: "unknown", reason: "inconclusive_readback" };
  }
  // Only an explicit `ap_enabled: false` with no AP status and no AP step is a negative. A null or
  // missing flag says the read established nothing, which is `unknown`.
  if (row.ap_enabled === false) {
    return { state: "not_admitted", evidence: "no AP record on the document" };
  }
  return { state: "unknown", reason: "inconclusive_readback" };
}

export interface AdmissionCheck {
  verdict: AdmissionVerdict["state"];
  /** True only when the readback proves nothing was recorded, so the document may be queued again. */
  retryable: boolean;
  reason?: string;
}

/**
 * Reads the authoritative AP status and reports what it establishes.
 *
 * - a confirmed admission never unlocks a retry;
 * - only a readback that *proves* non-admission unlocks one;
 * - an unavailable read (the GET failed) is its own outcome: unknown, never a success and never a
 *   retry.
 */
export async function reconcileApAdmission(
  readStatus: () => Promise<unknown>,
): Promise<AdmissionCheck> {
  let payload: unknown;
  try {
    payload = await readStatus();
  } catch {
    return { verdict: "unknown", retryable: false, reason: "readback_unavailable" };
  }
  const verdict = interpretApAdmission(payload);
  if (verdict.state === "confirmed") return { verdict: "confirmed", retryable: false };
  if (verdict.state === "not_admitted") return { verdict: "not_admitted", retryable: true };
  return { verdict: "unknown", retryable: false, reason: verdict.reason };
}

/** Maps a readback check onto the outcome the queue understands. */
export function outcomeFromAdmission(check: AdmissionCheck): HandoffOutcome {
  if (check.verdict === "confirmed") return "confirmed";
  if (check.verdict === "not_admitted") return "not_admitted";
  return "uncertain";
}

/**
 * Documents that may still be handed off: ready ones that are neither confirmed, queued nor held.
 * A refused document stays in the queue because the server rejected it outright, and a document the
 * readback proved is not in the AP workflow may be queued again.
 */
export function handoffQueue(
  readyIds: readonly string[],
  outcomes: Readonly<Record<string, HandoffOutcome>>,
): string[] {
  return readyIds.filter((id) => {
    const outcome = outcomes[id];
    return outcome === undefined || outcome === "refused" || outcome === "not_admitted";
  });
}

/** Documents whose last attempt has no authoritative answer yet. */
export function uncertainIds(
  readyIds: readonly string[],
  outcomes: Readonly<Record<string, HandoffOutcome>>,
): string[] {
  return readyIds.filter((id) => outcomes[id] === "uncertain");
}

/** Retry must target a genuinely failed document, never whichever document happens to be focused. */
export function retryTargetId<Row extends { id: string; state: string }>(
  rows: readonly Row[],
  focusedId: string | undefined,
): string | null {
  const focused = rows.find((row) => row.id === focusedId);
  if (focused && focused.state === "failed") return focused.id;
  return rows.find((row) => row.state === "failed")?.id ?? null;
}

export interface HandoffCounts {
  confirmed: number;
  refused: number;
  uncertain: number;
  queued?: number;
  not_admitted?: number;
}

/** Counts the outcomes of the documents in one run. */
export function countOutcomes(
  ids: readonly string[],
  outcomes: Readonly<Record<string, HandoffOutcome>>,
): Required<HandoffCounts> {
  const counts: Required<HandoffCounts> = {
    confirmed: 0,
    queued: 0,
    refused: 0,
    not_admitted: 0,
    uncertain: 0,
  };
  for (const id of ids) {
    const outcome = outcomes[id];
    if (outcome) counts[outcome] += 1;
  }
  return counts;
}

/**
 * Honest one-line summary of a hand-off run; never reports an uncertain result as success.
 *
 * The success line says "ready for AP matching", never "handed to AP matching": `prepare` makes the
 * structured fields available to matching, and only the AP workflow itself admits an invoice.
 */
export function handoffSummary(counts: HandoffCounts): {
  success: string | null;
  problem: string | null;
} {
  const plural = (n: number) => `${n} document${n === 1 ? "" : "s"}`;
  const queued = counts.queued ?? 0;
  const notAdmitted = counts.not_admitted ?? 0;
  const success = counts.confirmed ? `${plural(counts.confirmed)} ready for AP matching.` : null;
  const parts: string[] = [];
  if (queued) parts.push(`${plural(queued)} queued for AP extraction`);
  if (notAdmitted) parts.push(`${plural(notAdmitted)} confirmed not in the AP workflow — safe to hand off again`);
  if (counts.refused) parts.push(`${plural(counts.refused)} refused by the AP endpoint`);
  if (counts.uncertain) parts.push(`${plural(counts.uncertain)} unconfirmed — check the document before retrying`);
  return { success, problem: parts.length ? `${parts.join("; ")}.` : null };
}

/**
 * Reconciliation markers for hand-offs whose answer never arrived.
 *
 * This is not a financial record and decides nothing: it only keeps the *identity* of a document
 * whose attempt is unresolved across a reload or a navigation, so the console keeps blocking that
 * retry and can reconcile it read-only. Only the authoritative AP status read moves a document out
 * of this set — the marker says nothing about what the server did.
 *
 * Keys are workspace-scoped so switching workspace cannot carry a marker across tenants.
 */
const PENDING_PREFIX = "invoiai.handoff.pending:";

export function readPendingHandoffs(workspaceId: string | null | undefined): string[] {
  if (!workspaceId || typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(`${PENDING_PREFIX}${workspaceId}`);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string") : [];
  } catch {
    return [];
  }
}

/**
 * The held outcomes a surface should start with, read straight from the markers. Used as a lazy
 * `useState` initialiser so mounting does not need a synchronous state write inside an effect.
 */
export function pendingOutcomes(workspaceId: string | null | undefined): Record<string, HandoffOutcome> {
  const outcomes: Record<string, HandoffOutcome> = {};
  for (const id of readPendingHandoffs(workspaceId)) outcomes[id] = "uncertain";
  return outcomes;
}

export function writePendingHandoffs(
  workspaceId: string | null | undefined,
  ids: readonly string[],
): void {
  if (!workspaceId || typeof window === "undefined") return;
  try {
    const key = `${PENDING_PREFIX}${workspaceId}`;
    if (ids.length === 0) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify([...new Set(ids)]));
  } catch {
    // Storage is continuity only; the status readback stays authoritative without it.
  }
}

// ════════════════════════════════════════════════════════════════
// The one hand-off lifecycle
//
// Both batch surfaces (diagnostics and the batch console) drive the AP hand-off
// through `runHandoff` below. The rules it enforces, in order:
//
//   1. the attempt is *recorded before it is dispatched*, so a reload, navigation
//      or workspace switch while the request is in flight cannot lose the fact
//      that an operation may have reached the server;
//   2. the record is only cleared by an authoritative answer — a confirmed or
//      queued hand-off, a documented refusal, or a status read that proves
//      non-admission *after* the request could still have been committing;
//   3. a lost answer is never re-sent: the readback decides what the server holds;
//   4. a late response for workspace A never touches workspace B's state.
//
// The record is continuity, not a financial record: it says "an attempt exists",
// never what the server did with it.
// ════════════════════════════════════════════════════════════════

/** One recorded, unresolved attempt. `startedAt` is when the request was dispatched. */
export interface PendingRecord {
  documentId: string;
  startedAt: number;
}

/**
 * Storage port for pending attempts. `write` returns `false` when the browser refuses storage
 * (private mode, quota, blocked cookies), so callers can say "this attempt is not recorded"
 * instead of promising recovery they cannot give.
 */
export interface HandoffStore {
  read(workspaceId: string): PendingRecord[];
  write(workspaceId: string, records: readonly PendingRecord[]): boolean;
}

const PENDING_KEY_PREFIX = "invoiai.handoff.pending:";

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Normalises a stored payload. The current format is `[{documentId, startedAt}]`; a legacy array
 * of ids is still understood, so an upgrade never silently drops an unresolved attempt.
 */
function parseRecords(raw: string | null): PendingRecord[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const records: PendingRecord[] = [];
  for (const entry of parsed) {
    if (typeof entry === "string") records.push({ documentId: entry, startedAt: 0 });
    else if (entry && typeof entry === "object") {
      const record = entry as Partial<PendingRecord>;
      if (typeof record.documentId === "string" && record.documentId) {
        records.push({
          documentId: record.documentId,
          startedAt: typeof record.startedAt === "number" ? record.startedAt : 0,
        });
      }
    }
  }
  return records;
}

/** Session-backed store, workspace scoped so a marker cannot cross tenants. */
export const sessionHandoffStore: HandoffStore = {
  read(workspaceId) {
    if (!workspaceId) return [];
    const box = storage();
    if (!box) return [];
    try {
      return parseRecords(box.getItem(PENDING_KEY_PREFIX + workspaceId));
    } catch {
      return [];
    }
  },
  write(workspaceId, records) {
    if (!workspaceId) return false;
    const box = storage();
    if (!box) return false;
    try {
      const key = PENDING_KEY_PREFIX + workspaceId;
      const unique = new Map<string, PendingRecord>();
      for (const record of records) {
        const previous = unique.get(record.documentId);
        // Keep the earliest dispatch time: the settle window is about the original request.
        unique.set(
          record.documentId,
          previous && previous.startedAt <= record.startedAt ? previous : record,
        );
      }
      if (unique.size === 0) box.removeItem(key);
      else box.setItem(key, JSON.stringify([...unique.values()]));
      return true;
    } catch {
      return false;
    }
  },
};

export interface HandoffRunDeps {
  /** Workspace the attempts belong to. Captured once; never re-read mid-run. */
  workspaceId: string;
  prepare: (documentId: string) => Promise<unknown>;
  readStatus: (documentId: string) => Promise<unknown>;
  store?: HandoffStore;
  /** Clock, injectable so the settle window is testable. */
  now?: () => number;
  /**
   * How long after dispatch a "not admitted" read stays inconclusive. A request that may still be
   * committing must not be called safe to replay.
   */
  settleWindowMs?: number;
  /** False once the user switched workspace: late results must not reach the new workspace. */
  isWorkspaceCurrent?: () => boolean;
  /** Progressive reporting for the surface that started the run. */
  onOutcome?: (documentId: string, outcome: HandoffOutcome) => void;
}

export interface HandoffRunResult {
  outcomes: Record<string, HandoffOutcome>;
  /** False when an attempt could not be recorded: recovery after a reload is not guaranteed. */
  storageReliable: boolean;
  /** True when the workspace changed mid-run and late results were not applied to the surface. */
  crossWorkspace: boolean;
}

const DEFAULT_SETTLE_WINDOW_MS = 30_000;

/**
 * Resolves one dispatched attempt.
 *
 * `prepare` already answered (or threw): either that answer settles the document, or the
 * authoritative read does. A `not_admitted` read only counts once the settle window has passed,
 * because a request dispatched moments ago may still be applying.
 */
async function settleAttempt(
  outcome: HandoffOutcome,
  record: PendingRecord,
  deps: { readStatus: (documentId: string) => Promise<unknown>; now: () => number; settleWindowMs: number },
): Promise<HandoffOutcome> {
  if (outcome === "confirmed" || outcome === "queued" || outcome === "refused") return outcome;
  const check = await reconcileApAdmission(() => deps.readStatus(record.documentId));
  const resolved = outcomeFromAdmission(check);
  if (resolved !== "not_admitted") return resolved;
  // Non-admission is only safe to act on once the original request can no longer commit.
  const settled = deps.now() - (record.startedAt || 0) >= deps.settleWindowMs;
  return settled ? "not_admitted" : "uncertain";
}

function uniqueIds(ids: readonly string[]): string[] {
  return [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))];
}

/**
 * Runs one hand-off attempt for every id, in order, recording each attempt before dispatching it.
 * An id is dispatched at most once per run, so a run can never duplicate a hand-off.
 */
export async function runHandoff(
  documentIds: readonly string[],
  deps: HandoffRunDeps,
): Promise<HandoffRunResult> {
  const store = deps.store ?? sessionHandoffStore;
  const now = deps.now ?? (() => Date.now());
  const settleWindowMs = deps.settleWindowMs ?? DEFAULT_SETTLE_WINDOW_MS;
  const workspaceId = deps.workspaceId;
  const outcomes: Record<string, HandoffOutcome> = {};
  let storageReliable = true;
  let crossWorkspace = false;

  const current = () => (deps.isWorkspaceCurrent ? deps.isWorkspaceCurrent() : true);
  const report = (documentId: string, outcome: HandoffOutcome) => {
    outcomes[documentId] = outcome;
    if (current()) deps.onOutcome?.(documentId, outcome);
    else crossWorkspace = true;
  };

  const pending = new Map<string, PendingRecord>(
    store.read(workspaceId).map((record) => [record.documentId, record] as const),
  );
  const flushPending = () => {
    if (!store.write(workspaceId, [...pending.values()])) storageReliable = false;
  };
  const resolve = (documentId: string) => {
    if (!pending.delete(documentId)) return;
    flushPending();
  };

  for (const documentId of uniqueIds(documentIds)) {
    // 1. Record before dispatch. If storage refuses, the attempt still runs — the surface is told
    //    that recovery after a reload is not guaranteed, and nothing claims otherwise.
    const record: PendingRecord = { documentId, startedAt: now() };
    pending.set(documentId, record);
    flushPending();

    let outcome: HandoffOutcome;
    try {
      const verdict = interpretPrepareResponse(await deps.prepare(documentId));
      // `needs_readback` (nothing queued) and `unknown` (a body this build cannot read) are both
      // unsettled: the authoritative read decides, and neither is ever treated as success.
      outcome =
        verdict === "confirmed" || verdict === "queued"
          ? verdict
          : verdict === "needs_readback"
            ? "uncertain"
            : "uncertain";
    } catch (error: unknown) {
      outcome = classifyHandoffError(error);
    }

    const settled = await settleAttempt(outcome, record, { readStatus: deps.readStatus, now, settleWindowMs });
    report(documentId, settled);
    if (settled !== "uncertain") resolve(documentId);
  }

  return { outcomes, storageReliable, crossWorkspace };
}

/**
 * Read-only reconciliation of attempts left unresolved by an earlier run (reload, navigation,
 * workspace switch, crash). It never dispatches a request, so it cannot duplicate a hand-off.
 */
export async function reconcilePendingHandoffs(
  deps: Omit<HandoffRunDeps, "prepare"> & { documentIds?: readonly string[] },
): Promise<HandoffRunResult> {
  const store = deps.store ?? sessionHandoffStore;
  const now = deps.now ?? (() => Date.now());
  const settleWindowMs = deps.settleWindowMs ?? DEFAULT_SETTLE_WINDOW_MS;
  const workspaceId = deps.workspaceId;
  const outcomes: Record<string, HandoffOutcome> = {};
  let storageReliable = true;
  let crossWorkspace = false;

  const current = () => (deps.isWorkspaceCurrent ? deps.isWorkspaceCurrent() : true);
  const records = store.read(workspaceId);
  const filter = deps.documentIds ? new Set(uniqueIds(deps.documentIds)) : null;
  const remaining = new Map(records.map((record) => [record.documentId, record] as const));

  for (const record of records) {
    if (filter && !filter.has(record.documentId)) continue;
    const settled = await settleAttempt("uncertain", record, { readStatus: deps.readStatus, now, settleWindowMs });
    outcomes[record.documentId] = settled;
    if (settled !== "uncertain") remaining.delete(record.documentId);
    if (current()) deps.onOutcome?.(record.documentId, settled);
    else crossWorkspace = true;
  }

  if (!store.write(workspaceId, [...remaining.values()])) storageReliable = false;
  return { outcomes, storageReliable, crossWorkspace };
}
