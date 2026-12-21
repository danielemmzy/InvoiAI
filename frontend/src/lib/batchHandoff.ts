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
