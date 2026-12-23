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

/* ══════════════════════════════════════════════════════════════════════════════
 * The one hand-off lifecycle
 * ══════════════════════════════════════════════════════════════════════════════
 *
 * Kevin's Batch 2 findings on AP hand-off persistence, closed here:
 *
 *   1. the attempt is recorded *before* prepare is dispatched, so a reload, a
 *      navigation or a workspace switch while the request is in flight cannot lose
 *      the fact that an operation may already have reached the server;
 *   2. a storage write that fails refuses the dispatch — an attempt that cannot be
 *      remembered is not sent, because its recovery could not be guaranteed;
 *   3. a marker is only ever added or resolved one document at a time. Writing the
 *      pending set from whatever happens to be on screen silently discarded another
 *      batch's unresolved hand-off; the store now preserves every other marker;
 *   4. only an authoritative answer clears a marker: confirmed, queued, a documented
 *      refusal, or a status read that proves non-admission *after* the request could
 *      still have been committing;
 *   5. a late answer for workspace A never touches workspace B's state.
 *
 * The record is continuity, not a financial record: it says "an attempt exists",
 * never what the server did with it.
 */

/** One recorded, unresolved attempt. `startedAt` is when the request was dispatched. */
export interface PendingRecord {
  documentId: string;
  startedAt: number;
}

/**
 * Storage port for pending attempts.
 *
 * `read` returns `null` when the store could not be read *reliably* — storage blocked,
 * or a payload that cannot be parsed. An unreadable store is not an empty store: the
 * caller must refuse to dispatch rather than assume this document has no marker.
 *
 * `write` returns `false` when the browser refuses storage (private mode, quota, blocked
 * cookies), so the caller refuses to dispatch rather than promise a recovery it cannot
 * give.
 */
export interface HandoffStore {
  read(workspaceId: string): PendingRecord[] | null;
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
 * Parses a stored payload, or answers `null` when it cannot be trusted.
 *
 * Kevin's finding: the previous parser **dropped** members it could not read and returned
 * the rest, so a payload holding one good marker and one corrupt entry looked like a
 * shorter, healthy list — and the corrupt entry's unresolved attempt silently disappeared,
 * letting its document be handed off a second time. A stored pending marker is the only
 * record that a hand-off may already have reached the server, so a payload is either
 * entirely readable or it is unreadable:
 *
 *   - an empty or whitespace-only payload → `null` (a partial write, not "nothing pending")
 *   - invalid JSON, a non-array payload → `null`
 *   - a member that is not an object (including the legacy id string) → `null`
 *   - a member without a non-empty string `documentId` → `null`
 *   - a member whose `startedAt` is not a finite, non-negative number → `null`
 *
 * `[]` is the only value that means "nothing is pending".
 */
function parseRecords(raw: string | null): PendingRecord[] | null {
  // An absent key is the only value that means "nothing is pending". A present but empty (or
  // whitespace-only) payload is a partial or corrupt write: `if (!raw) return []` used to treat
  // it as an empty healthy store, which let the document be dispatched again.
  if (raw === null) return [];
  if (raw.trim() === "") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const records: PendingRecord[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const record = entry as { documentId?: unknown; startedAt?: unknown };
    if (typeof record.documentId !== "string" || !record.documentId.trim()) return null;
    if (typeof record.startedAt !== "number" || !Number.isFinite(record.startedAt) || record.startedAt < 0) return null;
    records.push({ documentId: record.documentId.trim(), startedAt: record.startedAt });
  }
  return records;
}

/** Session-backed store, workspace scoped so a marker cannot cross tenants. */
export const sessionHandoffStore: HandoffStore = {
  read(workspaceId) {
    if (!workspaceId) return null;
    const box = storage();
    // No storage object at all: nothing about this workspace's markers can be known.
    if (!box) return null;
    try {
      return parseRecords(box.getItem(PENDING_KEY_PREFIX + workspaceId));
    } catch {
      // A blocked storage read is unreadable, not "no pending attempts".
      return null;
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
        if (!record || typeof record.documentId !== "string" || !record.documentId) continue;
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

/** The unresolved hand-off identities recorded for this workspace. */
export function readPendingHandoffs(workspaceId: string | null | undefined): string[] {
  if (!workspaceId) return [];
  const records = sessionHandoffStore.read(workspaceId);
  // An unreadable store yields nothing to display; the surfaces treat that as "unknown".
  return (records ?? []).map((record) => record.documentId);
}

/** True when this workspace's store could not be read reliably. */
export function pendingHandoffsUnreadable(workspaceId: string | null | undefined): boolean {
  if (!workspaceId) return true;
  return sessionHandoffStore.read(workspaceId) === null;
}

/** Records one document's pending hand-off, preserving every other document's marker. */
export function recordPendingHandoff(
  workspaceId: string | null | undefined,
  documentId: string,
  startedAt: number = Date.now(),
  store: HandoffStore = sessionHandoffStore,
): boolean {
  if (!workspaceId || !documentId) return false;
  const existing = store.read(workspaceId);
  // An unreadable store cannot be merged with: writing now would silently drop the
  // markers it still holds.
  if (existing === null) return false;
  const next = existing.some((record) => record.documentId === documentId)
    ? existing
    : [...existing, { documentId, startedAt }];
  return store.write(workspaceId, next);
}

/** Clears one document's marker after an authoritative answer; nothing else is touched. */
export function resolvePendingHandoff(
  workspaceId: string | null | undefined,
  documentId: string,
  store: HandoffStore = sessionHandoffStore,
): boolean {
  if (!workspaceId || !documentId) return false;
  const existing = store.read(workspaceId);
  if (existing === null) return false;
  if (!existing.some((record) => record.documentId === documentId)) return true;
  return store.write(workspaceId, existing.filter((record) => record.documentId !== documentId));
}

/** The marker this workspace already holds for a document, if any. */
export function pendingHandoffFor(
  workspaceId: string | null | undefined,
  documentId: string,
  store: HandoffStore = sessionHandoffStore,
): { ok: true; record: PendingRecord | null } | { ok: false } {
  if (!workspaceId || !documentId) return { ok: false };
  const existing = store.read(workspaceId);
  if (existing === null) return { ok: false };
  return { ok: true, record: existing.find((entry) => entry.documentId === documentId) ?? null };
}

/**
 * The held outcomes a surface should start with, read straight from the markers. Used as
 * a lazy `useState` initialiser so mounting does not need a synchronous state write
 * inside an effect.
 */
export function pendingOutcomes(workspaceId: string | null | undefined): Record<string, HandoffOutcome> {
  const outcomes: Record<string, HandoffOutcome> = {};
  for (const id of readPendingHandoffs(workspaceId)) outcomes[id] = "uncertain";
  return outcomes;
}

export interface HandoffRunDeps {
  /** Workspace the attempts belong to. Captured once; never re-read mid-run. */
  workspaceId: string;
  prepare: (documentId: string) => Promise<unknown>;
  readStatus: (documentId: string) => Promise<unknown>;
  store?: HandoffStore;
  /** Clock, injectable so a dispatched attempt's start time is testable. */
  now?: () => number;
  /** False once the user switched workspace: late results must not reach the new workspace. */
  isWorkspaceCurrent?: () => boolean;
  /** Progressive reporting for the surface that started the run. */
  onOutcome?: (documentId: string, outcome: HandoffOutcome) => void;
}

export interface HandoffRunResult {
  outcomes: Record<string, HandoffOutcome>;
  /** False when an attempt could not be recorded, or a marker could not be updated. */
  storageReliable: boolean;
  /**
   * Documents that were *not* dispatched because the browser refused to record the
   * attempt, or could not read its existing markers reliably. Nothing was sent for them,
   * so they stay retryable — the surface must say so.
   */
  notDispatched: string[];
  /**
   * Documents that were not dispatched because this one already carries an unresolved
   * marker. They are held, not sent: the marker is the only record of a hand-off that may
   * already have reached the server.
   */
  heldByPendingMarker: string[];
  /** Documents never reached because the workspace changed mid-run. */
  stoppedByWorkspaceSwitch: string[];
  /** True when the workspace changed mid-run and late results were not applied to the surface. */
  crossWorkspace: boolean;
}

/**
 * Resolves one dispatched attempt.
 *
 * `prepare` already answered (or threw): either that answer settles the document, or the
 * authoritative read does.
 *
 * **Elapsed time is not evidence.** Kevin's finding: a clock plus a negative readback was
 * treated as proof that nothing had been admitted, which cleared the marker and unlocked a
 * second hand-off for a request that could still be committing. Time no longer decides
 * anything here. A `not_admitted` outcome is produced only when the endpoint itself
 * answered in full that it queued nothing *and* the read proves there is no AP record;
 * every other unresolved attempt stays `uncertain` and keeps its marker until an
 * authoritative answer — the AP workflow owning the document, a documented refusal, or
 * backend idempotency (DEP-09) — establishes what happened.
 */
async function settleAttempt(
  outcome: HandoffOutcome,
  record: PendingRecord,
  deps: { readStatus: (documentId: string) => Promise<unknown> },
  /** The endpoint itself answered in full that it queued nothing. */
  explicitNothingQueued = false,
): Promise<HandoffOutcome> {
  if (outcome === "confirmed" || outcome === "queued" || outcome === "refused") return outcome;
  const check = await reconcileApAdmission(() => deps.readStatus(record.documentId));
  const resolved = outcomeFromAdmission(check);
  if (resolved === "confirmed") return "confirmed";
  // A negative readback settles nothing on its own, however long the attempt has waited.
  if (resolved === "not_admitted" && explicitNothingQueued) return "not_admitted";
  return "uncertain";
}

function uniqueIds(ids: readonly string[]): string[] {
  return [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))];
}

/**
 * Runs one hand-off attempt for every id, in order, recording each attempt before
 * dispatching it. An id is dispatched at most once per run, so a run can never
 * duplicate a hand-off, and a document whose attempt could not be recorded is not sent.
 */
export async function runHandoff(
  documentIds: readonly string[],
  deps: HandoffRunDeps,
): Promise<HandoffRunResult> {
  const store = deps.store ?? sessionHandoffStore;
  const now = deps.now ?? (() => Date.now());
  const workspaceId = deps.workspaceId;
  const outcomes: Record<string, HandoffOutcome> = {};
  const notDispatched: string[] = [];
  const heldByPendingMarker: string[] = [];
  const stoppedByWorkspaceSwitch: string[] = [];
  let storageReliable = true;
  let crossWorkspace = false;

  // The workspace is captured once, and every await is followed by a fresh check: a run
  // that started in one workspace must never dispatch, read or report in another.
  const current = () => (deps.isWorkspaceCurrent ? deps.isWorkspaceCurrent() : true);
  const report = (documentId: string, outcome: HandoffOutcome) => {
    outcomes[documentId] = outcome;
    if (current()) deps.onOutcome?.(documentId, outcome);
    else crossWorkspace = true;
  };

  const queue = uniqueIds(documentIds);

  // 0. The markers of this workspace must be readable *before* anything is dispatched:
  //    an unreadable store cannot tell us whether this document already has an
  //    unresolved hand-off, so nothing is sent.
  if (store.read(workspaceId) === null) {
    return {
      outcomes,
      storageReliable: false,
      notDispatched: [...queue],
      heldByPendingMarker,
      stoppedByWorkspaceSwitch,
      crossWorkspace,
    };
  }

  for (let index = 0; index < queue.length; index += 1) {
    const documentId = queue[index];
    // 1. Fence the workspace before every dispatch.
    if (!current()) {
      crossWorkspace = true;
      stoppedByWorkspaceSwitch.push(...queue.slice(index));
      break;
    }

    // 2. An unresolved marker already exists for this document: it may already have
    //    reached the server, and a marker is only ever cleared by an authoritative
    //    answer. Nothing is dispatched.
    const pending = pendingHandoffFor(workspaceId, documentId, store);
    if (!pending.ok) {
      storageReliable = false;
      notDispatched.push(documentId);
      continue;
    }
    if (pending.record) {
      heldByPendingMarker.push(documentId);
      report(documentId, "uncertain");
      continue;
    }

    // 3. Record before dispatch. A refused write refuses the dispatch: sending an
    //    operation whose identity the browser could not keep would leave no way to
    //    reconcile it after a reload.
    const recorded = recordPendingHandoff(workspaceId, documentId, now(), store);
    if (!recorded) {
      storageReliable = false;
      notDispatched.push(documentId);
      continue;
    }
    const record = pendingHandoffFor(workspaceId, documentId, store);
    const marker: PendingRecord = record.ok && record.record ? record.record : { documentId, startedAt: now() };

    let outcome: HandoffOutcome;
    let explicitNothingQueued = false;
    try {
      const verdict = interpretPrepareResponse(await deps.prepare(documentId));
      // `needs_readback` (nothing queued) and `unknown` (a body this build cannot read)
      // are both unsettled: the authoritative read decides, and neither is success.
      outcome = verdict === "confirmed" || verdict === "queued" ? verdict : "uncertain";
      explicitNothingQueued = verdict === "needs_readback";
    } catch (error: unknown) {
      outcome = classifyHandoffError(error);
    }

    // The readback is reconciliation: it is fenced before it starts and again when its
    // answer arrives. A response that lands after the user changed workspace is stale
    // evidence about another tenant — it is not applied, and the marker of the workspace
    // that dispatched it is preserved for that workspace to resolve later.
    if (!current()) {
      crossWorkspace = true;
      stoppedByWorkspaceSwitch.push(...queue.slice(index + 1));
      break;
    }
    const settled = await settleAttempt(outcome, marker, { readStatus: deps.readStatus }, explicitNothingQueued);
    if (!current()) {
      crossWorkspace = true;
      stoppedByWorkspaceSwitch.push(...queue.slice(index + 1));
      break;
    }
    report(documentId, settled);
    if (settled !== "uncertain") {
      if (!resolvePendingHandoff(workspaceId, documentId, store)) storageReliable = false;
    }
  }

  return { outcomes, storageReliable, notDispatched, heldByPendingMarker, stoppedByWorkspaceSwitch, crossWorkspace };
}

/**
 * Read-only reconciliation of attempts left unresolved by an earlier run (reload,
 * navigation, workspace switch, crash). It never dispatches a request, so it cannot
 * duplicate a hand-off, and it only clears a marker on an authoritative answer.
 */
export async function reconcilePendingHandoffs(
  deps: Omit<HandoffRunDeps, "prepare"> & { documentIds?: readonly string[] },
): Promise<HandoffRunResult> {
  const store = deps.store ?? sessionHandoffStore;
  const workspaceId = deps.workspaceId;
  const outcomes: Record<string, HandoffOutcome> = {};
  let storageReliable = true;
  let crossWorkspace = false;

  const current = () => (deps.isWorkspaceCurrent ? deps.isWorkspaceCurrent() : true);
  const records = store.read(workspaceId);
  if (records === null) {
    // An unreadable store is reported, never treated as "nothing outstanding".
    return { outcomes, storageReliable: false, notDispatched: [], heldByPendingMarker: [], stoppedByWorkspaceSwitch: [], crossWorkspace };
  }
  const filter = deps.documentIds ? new Set(uniqueIds(deps.documentIds)) : null;
  const considered = records.filter((record) => !filter || filter.has(record.documentId));
  const stopped: string[] = [];

  for (let index = 0; index < considered.length; index += 1) {
    const record = considered[index];
    // 1. Fence the workspace before every reconciliation read.
    if (!current()) {
      crossWorkspace = true;
      stopped.push(...considered.slice(index).map((entry) => entry.documentId));
      break;
    }
    // A marker is only cleared by an authoritative answer: the AP workflow owning the
    // document, or a definitive refusal. A negative readback after any amount of elapsed
    // time leaves it unresolved.
    const settled = await settleAttempt("uncertain", record, { readStatus: deps.readStatus });
    // 2. Fence again when the answer arrives. A stale response is not applied to the
    //    active workspace and does not clear the originating workspace's marker.
    if (!current()) {
      crossWorkspace = true;
      stopped.push(...considered.slice(index).map((entry) => entry.documentId));
      break;
    }
    outcomes[record.documentId] = settled;
    if (settled !== "uncertain") {
      if (!resolvePendingHandoff(workspaceId, record.documentId, store)) storageReliable = false;
    }
    deps.onOutcome?.(record.documentId, settled);
  }

  return {
    outcomes,
    storageReliable,
    notDispatched: [],
    heldByPendingMarker: [],
    stoppedByWorkspaceSwitch: stopped,
    crossWorkspace,
  };
}
