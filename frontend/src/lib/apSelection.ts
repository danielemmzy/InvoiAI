import { KNOWN_AP_STATUSES } from "./batchHandoff.ts";

/**
 * AP document selection gate.
 *
 * `POST /ap/documents/{id}/select` admits a document into the AP workflow. Running
 * it again on a document that is already in the workflow restarts it — the
 * "processing from scratch" defect reported after opening an exception and
 * returning to AP.
 *
 * Kevin's 24 December finding: the previous gate dispatched whenever the status
 * was missing, unrecognised, unreadable, or after a lost response. Automatic
 * selection is now permitted only when an authoritative, successful, exact
 * workspace/document status read explicitly shows the document has not been
 * admitted yet, and when no selection attempt is already on record.
 *
 * The attempt record is written BEFORE dispatch and survives navigation, a
 * remount, a reload, a workspace switch and a lost response. A failed request
 * does NOT clear it — only an authoritative readback that proves admission, or a
 * documented refusal, may.
 */

const STORE_KEY = "invoiai.ap-selection-attempts.v1";

export interface SelectionMemory {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type SelectionState = "none" | "unresolved" | "confirmed" | "unreadable";

export interface SelectionRecord {
  state: "unresolved" | "confirmed";
  startedAt: string;
}

function defaultMemory(): SelectionMemory | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function selectionKey(workspaceId: string, documentId: string): string {
  return `${workspaceId}:${documentId}`;
}

function isSelectionRecord(value: unknown): value is SelectionRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Partial<SelectionRecord>;
  return (record.state === "unresolved" || record.state === "confirmed") && typeof record.startedAt === "string";
}

/** No storage, a thrown read, or malformed JSON all mean "cannot prove nothing is pending". */
export function readSelectionStore(memory: SelectionMemory | null): {
  readable: boolean;
  records: Record<string, SelectionRecord>;
} {
  if (!memory) return { readable: false, records: {} };
  try {
    const raw = memory.getItem(STORE_KEY);
    if (raw === null || raw === "") return { readable: true, records: {} };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { readable: false, records: {} };
    const records: Record<string, SelectionRecord> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!isSelectionRecord(value)) return { readable: false, records: {} };
      records[key] = value;
    }
    return { readable: true, records };
  } catch {
    return { readable: false, records: {} };
  }
}

function writeSelectionStore(memory: SelectionMemory | null, records: Record<string, SelectionRecord>): boolean {
  if (!memory) return false;
  try {
    memory.setItem(STORE_KEY, JSON.stringify(records));
    return true;
  } catch {
    return false;
  }
}

export function selectionState(
  workspaceId: string | null | undefined,
  documentId: string | null | undefined,
  memory: SelectionMemory | null = defaultMemory(),
): SelectionState {
  if (!workspaceId || !documentId) return "unreadable";
  const store = readSelectionStore(memory);
  if (!store.readable) return "unreadable";
  const record = store.records[selectionKey(workspaceId, documentId)];
  if (!record) return "none";
  return record.state === "confirmed" ? "confirmed" : "unresolved";
}

/**
 * Records the intent to select BEFORE the request is dispatched.
 *
 * Returns false when the attempt could not be stored — the caller must then not
 * dispatch, because an unanswered request could not be remembered.
 */
export function beginSelectionAttempt(
  workspaceId: string | null | undefined,
  documentId: string | null | undefined,
  now: number = Date.now(),
  memory: SelectionMemory | null = defaultMemory(),
): boolean {
  if (!workspaceId || !documentId) return false;
  const store = readSelectionStore(memory);
  if (!store.readable) return false;
  const key = selectionKey(workspaceId, documentId);
  if (store.records[key]) return false;
  return writeSelectionStore(memory, {
    ...store.records,
    [key]: { state: "unresolved", startedAt: new Date(now).toISOString() },
  });
}

/** Marks the documented refusal only — the one outcome that applied nothing. */
export function releaseSelectionAttempt(
  workspaceId: string | null | undefined,
  documentId: string | null | undefined,
  memory: SelectionMemory | null = defaultMemory(),
): void {
  if (!workspaceId || !documentId) return;
  const store = readSelectionStore(memory);
  if (!store.readable) return;
  const key = selectionKey(workspaceId, documentId);
  if (!store.records[key]) return;
  const next = { ...store.records };
  delete next[key];
  writeSelectionStore(memory, next);
}

/** Confirms admission only once an authoritative read proves the document is in AP. */
export function confirmSelectionAttempt(
  workspaceId: string | null | undefined,
  documentId: string | null | undefined,
  memory: SelectionMemory | null = defaultMemory(),
): boolean {
  if (!workspaceId || !documentId) return false;
  const store = readSelectionStore(memory);
  if (!store.readable) return false;
  const key = selectionKey(workspaceId, documentId);
  const existing = store.records[key];
  const startedAt = existing?.startedAt ?? new Date().toISOString();
  return writeSelectionStore(memory, { ...store.records, [key]: { state: "confirmed", startedAt } });
}

/**
 * One AP status read, as issued and as answered.
 *
 * The response body is validated here rather than trusted: Kevin's 23:38 review found
 * that the previous gate coalesced an absent or empty `ap_status` to "no status" and so
 * treated malformed, foreign or stale answers as authority to admit a document.
 *
 * Nothing here is optional or defaulted. `response` is the raw body; identity and the
 * status field are checked explicitly.
 */
export interface ApStatusEvidence {
  /** True only when the request completed successfully. */
  ok: boolean;
  /** The workspace the request was issued for. */
  requestedWorkspaceId: string | null | undefined;
  /** The document the request was issued for. */
  requestedDocumentId: string | null | undefined;
  /** The raw response body — validated, never trusted. */
  response: unknown;
  /** Workspace epoch when the read started, and when the decision is taken. */
  epochAtRequest: number | undefined;
  epochNow: number | undefined;
}

export type ApStatusRejectionReason =
  | "read_failed"
  | "epoch_missing"
  | "workspace_changed"
  | "malformed_response"
  | "document_mismatch"
  | "status_field_absent"
  | "status_not_first_admission"
  | "status_unrecognised";

export type ApStatusVerdict =
  | { kind: "first_admission" }
  | { kind: "already_admitted"; apStatus: string }
  | { kind: "not_authorized"; reason: ApStatusRejectionReason };

function trimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Reads one status response against the request that produced it.
 *
 * First admission is authorised only by an explicit server-defined `ap_status: null` on
 * a successful response whose own document identity matches the document that was asked
 * about, taken in the same workspace epoch. An absent field, an empty string, an
 * unrecognised status or a foreign identity authorises nothing.
 */
export function assessApStatusEvidence(evidence: ApStatusEvidence | null | undefined): ApStatusVerdict {
  if (!evidence || evidence.ok !== true) return { kind: "not_authorized", reason: "read_failed" };

  // The origin epoch is captured when the request is issued and travels with the
  // answer. A missing or non-numeric epoch cannot prove which workspace epoch asked for
  // this response, so it authorises nothing.
  const originEpoch = evidence.epochAtRequest;
  const currentEpoch = evidence.epochNow;
  const isValidEpoch = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value) && value > 0;
  if (!isValidEpoch(originEpoch) || !isValidEpoch(currentEpoch)) {
    return { kind: "not_authorized", reason: "epoch_missing" };
  }
  if (originEpoch !== currentEpoch) return { kind: "not_authorized", reason: "workspace_changed" };

  const body = evidence.response;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { kind: "not_authorized", reason: "malformed_response" };
  }
  const record = body as Record<string, unknown>;

  const requested = trimmed(evidence.requestedDocumentId);
  if (!requested) return { kind: "not_authorized", reason: "document_mismatch" };
  // The response must name the document that was asked about. A response for another
  // document is never evidence about this one.
  if (trimmed(record.id) !== requested) return { kind: "not_authorized", reason: "document_mismatch" };

  if (!Object.prototype.hasOwnProperty.call(record, "ap_status")) {
    return { kind: "not_authorized", reason: "status_field_absent" };
  }

  const status = record.ap_status;
  if (status === null) return { kind: "first_admission" };
  if (typeof status === "string") {
    const value = status.trim();
    // An empty string is not an explicit null and is not first-admission evidence.
    if (value === "") return { kind: "not_authorized", reason: "status_not_first_admission" };
    if (KNOWN_AP_STATUSES.has(value)) return { kind: "already_admitted", apStatus: value };
    return { kind: "not_authorized", reason: "status_unrecognised" };
  }
  return { kind: "not_authorized", reason: "status_not_first_admission" };
}

/** The request and the decision must name the same workspace and document. */
function identityMatches(
  evidence: ApStatusEvidence,
  workspaceId: string,
  documentId: string,
): boolean {
  return trimmed(evidence.requestedWorkspaceId) === workspaceId
    && trimmed(evidence.requestedDocumentId) === documentId;
}

/**
 * Whether to dispatch `POST /ap/documents/{id}/select` now.
 *
 * First admission is permitted only when every one of these holds:
 *   - a document and a workspace identity exist;
 *   - the read was issued, and answered, for this exact workspace and document;
 *   - the read succeeded in the same workspace epoch;
 *   - the response carries an explicit server-defined `ap_status: null`, and
 *   - no selection attempt is on record for this workspace and document.
 */
export function shouldAutoSelectInvoice(input: {
  workspaceId: string | null | undefined;
  documentId: string | null | undefined;
  evidence: ApStatusEvidence;
  memory?: SelectionMemory | null;
}): boolean {
  const workspaceId = trimmed(input.workspaceId);
  const documentId = trimmed(input.documentId);
  if (!workspaceId || !documentId) return false;
  if (!input.evidence || !identityMatches(input.evidence, workspaceId, documentId)) return false;

  const verdict = assessApStatusEvidence(input.evidence);
  if (verdict.kind !== "first_admission") return false;

  const memory = input.memory === undefined ? defaultMemory() : input.memory;
  return selectionState(workspaceId, documentId, memory) === "none";
}

/**
 * Whether an authoritative read proves the document is now inside the AP workflow.
 * The same identity and epoch rules apply before a previous attempt is confirmed.
 */
export function shouldConfirmSelection(input: {
  workspaceId: string | null | undefined;
  documentId: string | null | undefined;
  evidence: ApStatusEvidence;
}): boolean {
  const workspaceId = trimmed(input.workspaceId);
  const documentId = trimmed(input.documentId);
  if (!workspaceId || !documentId) return false;
  if (!input.evidence || !identityMatches(input.evidence, workspaceId, documentId)) return false;
  return assessApStatusEvidence(input.evidence).kind === "already_admitted";
}
