import { KNOWN_AP_STATUSES } from "./batchHandoff.ts";

/**
 * AP document selection gate.
 *
 * `POST /ap/documents/{id}/select` starts the AP workflow for a document that is
 * not in it yet. Running it again on a document that already has an AP status
 * would send it back through the early states — the "processing from scratch"
 * defect reported when a user opened an exception and returned to AP.
 *
 * Selection therefore only happens:
 *   - for a document that has no AP status at all,
 *   - in a known workspace,
 *   - once per (workspace, document) in this browser session.
 *
 * Everything else is a no-op: an ordinary navigation is not a processing event.
 */

const SELECTED_KEY = "invoiai.ap-selected-documents.v1";

export interface SelectionMemory {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultMemory(): SelectionMemory | null {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return null;
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function selectionKey(workspaceId: string, documentId: string): string {
  return `${workspaceId}:${documentId}`;
}

function readSelected(memory: SelectionMemory | null): string[] {
  if (!memory) return [];
  try {
    const raw = memory.getItem(SELECTED_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is string => typeof entry === "string");
  } catch {
    return [];
  }
}

export function hasSelected(documentId: string, workspaceId: string | null, memory: SelectionMemory | null = defaultMemory()): boolean {
  if (!workspaceId || !documentId) return false;
  return readSelected(memory).includes(selectionKey(workspaceId, documentId));
}

export function rememberSelected(documentId: string, workspaceId: string | null, memory: SelectionMemory | null = defaultMemory()): void {
  if (!workspaceId || !documentId || !memory) return;
  const key = selectionKey(workspaceId, documentId);
  const existing = readSelected(memory);
  if (existing.includes(key)) return;
  try {
    memory.setItem(SELECTED_KEY, JSON.stringify([...existing, key].slice(-50)));
  } catch {
    // A full session store only costs us the memo, not correctness: the AP status
    // check still refuses to re-select a document that is already in the workflow.
  }
}

/**
 * Whether to dispatch `POST /ap/documents/{id}/select` now.
 *
 * An AP status that the contract recognises means the document is already inside
 * the AP workflow: selecting it again would restart it. An unrecognised or
 * missing status is *not* proof either way — the caller must only pass a status
 * it actually read, and `null` means "no status was read", which does not unlock
 * a selection for a document this session already selected.
 */
export function shouldAutoSelectInvoice(input: {
  workspaceId: string | null | undefined;
  documentId: string | null | undefined;
  apStatus: string | null | undefined;
  memory?: SelectionMemory | null;
}): boolean {
  const workspaceId = (input.workspaceId ?? "").trim();
  const documentId = (input.documentId ?? "").trim();
  if (!workspaceId || !documentId) return false;
  const status = (input.apStatus ?? "").trim();
  if (status !== "" && KNOWN_AP_STATUSES.has(status)) return false;
  const memory = input.memory === undefined ? defaultMemory() : input.memory;
  if (hasSelected(documentId, workspaceId, memory)) return false;
  return true;
}
