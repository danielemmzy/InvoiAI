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
 * The result of one authoritative AP status read.
 *
 * `ok` is true only when the read actually completed. A read that failed, threw or
 * never returned is not evidence that the document is un-admitted.
 */
export interface ApStatusRead {
  ok: boolean;
  /** The workspace this read was issued for. Must equal the current workspace exactly. */
  workspaceId: string | null | undefined;
  /** The authoritative `ap_status`, or null when the document has none. */
  apStatus: string | null | undefined;
}

/**
 * Whether to dispatch `POST /ap/documents/{id}/select` now.
 *
 * First admission is permitted only when every one of these holds:
 *   - a document and a workspace identity exist;
 *   - the status read completed successfully, for this exact workspace;
 *   - the read reported no AP status at all (first admission), and
 *   - no selection attempt is on record for this workspace and document.
 *
 * An unknown, unrecognised or missing status is not permission to select.
 */
export function shouldAutoSelectInvoice(input: {
  workspaceId: string | null | undefined;
  documentId: string | null | undefined;
  statusRead: ApStatusRead;
  memory?: SelectionMemory | null;
}): boolean {
  const workspaceId = (input.workspaceId ?? "").trim();
  const documentId = (input.documentId ?? "").trim();
  if (!workspaceId || !documentId) return false;

  const read = input.statusRead;
  if (!read || read.ok !== true) return false;
  if ((read.workspaceId ?? "").trim() !== workspaceId) return false;

  const status = (read.apStatus ?? "").trim();
  // Any status at all — recognised or not — means this is not a first admission.
  if (status !== "") return false;
  if (KNOWN_AP_STATUSES.has(status)) return false;

  const memory = input.memory === undefined ? defaultMemory() : input.memory;
  return selectionState(workspaceId, documentId, memory) === "none";
}
