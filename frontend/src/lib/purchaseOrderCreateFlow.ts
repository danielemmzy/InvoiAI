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
  readAttemptSnapshot,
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
  | {
      kind: "blocked";
      reason:
        | "in_flight"
        | "unresolved_attempt"
        | "storage_unavailable"
        | "attempt_store_unreadable"
        | "workspace_changed";
    };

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

/**
 * Canonical decimal form of a financial value, or `null` when the value is not a
 * usable amount.
 *
 * Coercion is not allowed: `Number("")`, `Number(null)`, `Number(false)` and
 * `Number([])` all silently become `0`, which would let a missing amount confirm a
 * different one. `null` means "not a value we can compare", and every caller must
 * treat that as a refusal to confirm.
 */
export function decimalKey(value: unknown): string | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return normaliseDecimal(value.toString());
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return null;
    return normaliseDecimal(trimmed);
  }
  return null;
}

/** Exact decimal normalisation — no rounding, no `Number()` coercion, no truncation. */
function normaliseDecimal(text: string): string | null {
  const match = /^([+-]?)(\d+|\d*\.\d+)([eE][+-]?\d+)?$/.exec(text.replace(/_/g, ""));
  if (!match) return null;
  const sign = match[1] === "-" ? "-" : "";
  const exponent = match[3] ? Number.parseInt(match[3].slice(1), 10) : 0;
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 30) return null;
  const [intPart, fracPart = ""] = match[2].split(".");
  const digits = `${intPart}${fracPart}`;
  // How many digits sit before the decimal point once the exponent is applied.
  const pointIndex = intPart.length + exponent;
  let intDigits: string;
  let fracDigits: string;
  if (pointIndex <= 0) {
    intDigits = "0";
    fracDigits = `${"0".repeat(-pointIndex)}${digits}`;
  } else if (pointIndex >= digits.length) {
    intDigits = `${digits}${"0".repeat(pointIndex - digits.length)}`;
    fracDigits = "";
  } else {
    intDigits = digits.slice(0, pointIndex);
    fracDigits = digits.slice(pointIndex);
  }
  intDigits = intDigits.replace(/^0+(?=\d)/, "");
  fracDigits = fracDigits.replace(/0+$/, "");
  const magnitude = fracDigits ? `${intDigits}.${fracDigits}` : intDigits;
  if (magnitude === "0") return "0";
  return `${sign}${magnitude}`;
}

function sameAmount(a: unknown, b: unknown): boolean {
  const ka = decimalKey(a);
  const kb = decimalKey(b);
  // Both sides must be real, comparable amounts. A missing value on either side
  // is not a match — it is the absence of proof.
  if (ka === null || kb === null) return false;
  return ka === kb;
}

function sameCurrency(a: unknown, b: unknown): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ca = a.trim().toUpperCase();
  const cb = b.trim().toUpperCase();
  return ca !== "" && ca === cb;
}

function samePoNumber(a: unknown, b: unknown): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const na = a.trim().toUpperCase();
  const nb = b.trim().toUpperCase();
  return na !== "" && na === nb;
}

/** The readback must be the same record, field for field — not merely the same PO number. */
export function readbackConfirms(created: PoRecord, readback: PoRecord): boolean {
  if (!created || !readback) return false;
  if (typeof readback.id !== "string" || readback.id === "") return false;
  if (readback.id !== created.id) return false;
  if (!samePoNumber(readback.po_number, created.po_number)) return false;
  if ((readback.vendor_id ?? null) !== (created.vendor_id ?? null)) return false;
  if (!sameAmount(readback.amount, created.amount)) return false;
  // A currency that is missing on either side leaves the financial identity
  // unknown; unknown is not a match.
  if (!sameCurrency(readback.currency, created.currency)) return false;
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
  /**
   * Monotonic counter that changes on every workspace switch, including
   * A→B→A. `isWorkspaceCurrent` alone cannot see that round trip; the epoch
   * makes a stale submission recognisable even when the workspace id matches
   * again.
   */
  workspaceEpoch?: () => number;
  newId: () => string;
  now: () => number;
}

export interface PurchaseOrderSubmitter {
  /** The workspace this submitter is bound to. */
  readonly workspaceId: string;
  submit(input: PoCreateInput): Promise<SubmitOutcome>;
  isInFlight(): boolean;
  /** `false` when the saved attempt state cannot be read — the form must fail closed. */
  isStoreReadable(): boolean;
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

      // 2. The workspace this submitter belongs to must still be the live one
      //    before anything is dispatched.
      const epochAtStart = deps.workspaceEpoch?.();
      if (!deps.isWorkspaceCurrent()) return { kind: "blocked", reason: "workspace_changed" };

      // 3. An existing unresolved attempt for this PO number is never replaced.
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
      if (stored === "unreadable") return { kind: "blocked", reason: "attempt_store_unreadable" };
      if (stored === "conflict") return { kind: "blocked", reason: "unresolved_attempt" };

      /** Re-checked at every asynchronous boundary, including the A→B→A round trip. */
      const stillCurrent = (): boolean => {
        if (!deps.isWorkspaceCurrent()) return false;
        if (epochAtStart === undefined) return true;
        const nowEpoch = deps.workspaceEpoch?.();
        return nowEpoch === undefined || nowEpoch === epochAtStart;
      };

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

      if (!stillCurrent()) {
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
      // The readback is another asynchronous boundary: a switch that happened while it
      // was in flight must not be reported as a completion in this workspace.
      if (!stillCurrent()) {
        clearPurchaseOrderAttempt(attempt.workspaceId, poNumber, attempt.id, storage);
        return { kind: "blocked", reason: "workspace_changed" };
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
    isStoreReadable: () => readAttemptSnapshot(storage).readable,
    pending: (poNumber: string) => readPurchaseOrderAttempt(deps.workspaceId, poNumber, storage),
    resolve: (poNumber: string, attemptId?: string) =>
      clearPurchaseOrderAttempt(deps.workspaceId, poNumber, attemptId, storage),
  };
}
