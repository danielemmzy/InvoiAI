/**
 * Purchase-order creation submission rules.
 *
 * `POST /purchase-orders` has no idempotency key (verified in
 * `backend/app/routers/purchase_orders.py`), so the client cannot ask the server
 * to deduplicate. The safeguards therefore live here:
 *
 * 1. a synchronous in-flight fence before any network dispatch;
 * 2. one immutable attempt identity and payload, persisted before dispatch;
 * 3. a fail-closed rule when attempt storage is unavailable;
 * 4. a readback that proves the exact record — not just its PO number;
 * 5. an unresolved outcome (no second create) after a lost answer or a readback
 *    that does not settle the question.
 */

import {
  clearPurchaseOrderAttempt,
  defaultStorage,
  readPurchaseOrderAttempt,
  recordPurchaseOrderAttempt,
  type PendingPurchaseOrderAttempt,
  type StorageLike,
} from "./purchaseOrderAttemptStore.ts";

export interface PoCreateInput {
  po_number: string;
  vendor_id: string | null;
  amount: number;
  currency: string;
  description: string | null;
  issued_date: string | null;
  expiry_date: string | null;
}

export interface PoRecord {
  id: string;
  po_number: string;
  vendor_id?: string | null;
  amount?: number | string | null;
  currency?: string | null;
}

export type SubmitOutcome =
  | { kind: "created"; record: PoRecord; attemptId: string }
  | { kind: "refused"; message: string }
  | { kind: "unresolved"; attempt: PendingPurchaseOrderAttempt; message: string }
  | { kind: "blocked"; reason: "in_flight" | "unresolved_attempt" | "storage_unavailable" | "workspace_changed" };

/**
 * Statuses the PO contract uses for a request that applied nothing:
 * `create_purchase_order` raises 403 (no permission), 404 (unknown vendor), 422
 * (validation). The BFF answers 400/401/405/415 for requests that never reached
 * the mutation. 408/425/429 are not proof that nothing was applied.
 */
const REFUSAL_STATUSES: ReadonlySet<number> = new Set([400, 401, 403, 404, 405, 409, 415, 422]);

export function classifyCreateError(error: unknown): "refused" | "uncertain" {
  const status = (error as { response?: { status?: number } } | null | undefined)?.response?.status;
  if (typeof status === "number" && REFUSAL_STATUSES.has(status)) return "refused";
  return "uncertain";
}

function sameAmount(a: unknown, b: unknown): boolean {
  if (a === undefined || b === undefined) return true;
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isFinite(na) || !Number.isFinite(nb)) return false;
  return Math.round(na * 100) === Math.round(nb * 100);
}

/** The readback must be the same record, field for field — not merely the same PO number. */
export function readbackConfirms(created: PoRecord, readback: PoRecord): boolean {
  if (!readback || typeof readback.id !== "string" || readback.id === "") return false;
  if (readback.id !== created.id) return false;
  if (readback.po_number !== created.po_number) return false;
  if ((readback.vendor_id ?? null) !== (created.vendor_id ?? null)) return false;
  if (!sameAmount(readback.amount, created.amount)) return false;
  if (created.currency && readback.currency && readback.currency.toUpperCase() !== created.currency.toUpperCase()) return false;
  return true;
}

/** Authoritative register readback: a row that matches the attempt's own identity settles it. */
export function lookupConfirmsAttempt(attempt: PendingPurchaseOrderAttempt, rows: PoRecord[]): PoRecord | null {
  const wanted = attempt.poNumber.trim().toUpperCase();
  const match = rows.find(
    (row) =>
      row.po_number.trim().toUpperCase() === wanted
      && (row.vendor_id ?? null) === ((attempt.request.vendor_id as string | null) ?? null),
  );
  return match ?? null;
}

export interface SubmitDeps {
  workspaceId: string;
  storage?: StorageLike | null;
  create: (input: PoCreateInput) => Promise<PoRecord>;
  readback: (id: string) => Promise<PoRecord>;
  isWorkspaceCurrent: () => boolean;
  newId: () => string;
  now: () => number;
}

export interface PurchaseOrderSubmitter {
  /** The workspace this submitter is bound to. */
  readonly workspaceId: string;
  submit(input: PoCreateInput): Promise<SubmitOutcome>;
  isInFlight(): boolean;
  pending(poNumber: string): PendingPurchaseOrderAttempt | null;
  /** Clears an unresolved attempt after an authoritative register lookup settled it. */
  resolve(poNumber: string, attemptId?: string): void;
}

export function createPurchaseOrderSubmitter(deps: SubmitDeps): PurchaseOrderSubmitter {
  const storage = deps.storage === undefined ? defaultStorage() : deps.storage;
  let inFlight = false;

  const submit = async (input: PoCreateInput): Promise<SubmitOutcome> => {
    // 1. Synchronous fence. Two quick Enters reach here in the same tick; the first
    //    sets the flag before any await, so the second is answered without a POST.
    if (inFlight) return { kind: "blocked", reason: "in_flight" };
    inFlight = true;
    try {
      const poNumber = input.po_number.trim();

      // 2. An existing unresolved attempt for this PO number is never replaced.
      const existing = readPurchaseOrderAttempt(deps.workspaceId, poNumber, storage);
      if (existing) return { kind: "blocked", reason: "unresolved_attempt" };

      // 3. Immutable attempt identity + payload, written before dispatch.
      const attempt: PendingPurchaseOrderAttempt = {
        id: deps.newId(),
        workspaceId: deps.workspaceId,
        poNumber,
        request: Object.freeze({ ...input }),
        createdAt: new Date(deps.now()).toISOString(),
      };
      const stored = recordPurchaseOrderAttempt(attempt, storage);
      if (stored === "unavailable") return { kind: "blocked", reason: "storage_unavailable" };
      if (stored === "conflict") return { kind: "blocked", reason: "unresolved_attempt" };

      let created: PoRecord;
      try {
        created = await deps.create({ ...input });
      } catch (error) {
        if (classifyCreateError(error) === "refused") {
          // A documented refusal applied nothing: clear and let the user correct the form.
          clearPurchaseOrderAttempt(deps.workspaceId, poNumber, attempt.id, storage);
          return { kind: "refused", message: (error as Error)?.message ?? "The purchase order was refused." };
        }
        // No answer, or an answer that does not prove the outcome. Keep the attempt.
        return { kind: "unresolved", attempt, message: "The response was lost. This purchase order may already exist — check the register before doing anything else." };
      }

      if (!deps.isWorkspaceCurrent()) {
        // The record belongs to the workspace that created it; the current view is another
        // workspace, so completion must not be shown here. The attempt is settled there.
        clearPurchaseOrderAttempt(attempt.workspaceId, poNumber, attempt.id, storage);
        return { kind: "blocked", reason: "workspace_changed" };
      }

      let readback: PoRecord;
      try {
        readback = await deps.readback(created.id);
      } catch {
        return { kind: "unresolved", attempt, message: `${created.po_number} may have been created, but it could not be re-read. Check the register before retrying.` };
      }
      if (!readbackConfirms(created, readback)) {
        return { kind: "unresolved", attempt, message: `The created record did not match the readback. Check the register for ${created.po_number} before acting.` };
      }

      clearPurchaseOrderAttempt(deps.workspaceId, poNumber, attempt.id, storage);
      return { kind: "created", record: readback, attemptId: attempt.id };
    } finally {
      inFlight = false;
    }
  };

  return {
    workspaceId: deps.workspaceId,
    submit,
    isInFlight: () => inFlight,
    pending: (poNumber: string) => readPurchaseOrderAttempt(deps.workspaceId, poNumber, storage),
    resolve: (poNumber: string, attemptId?: string) =>
      clearPurchaseOrderAttempt(deps.workspaceId, poNumber, attemptId, storage),
  };
}
