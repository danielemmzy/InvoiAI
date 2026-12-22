/**
 * Authoritative AP dashboard data rules.
 *
 * Summary and aging are independent endpoints: their currencies, availability
 * and completeness are kept separate. A currency from one response is never
 * used to label another response, a missing bucket is never zero, and a
 * duplicate or malformed bucket set is rejected instead of summed.
 */

import type { AgingBucket } from "../api/ap.ts";

export const AGING_KEYS: AgingBucket["bucket"][] = ["current", "1_30", "31_60", "61_90", "90_plus"];

export function reportedCurrency(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return code || null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function finite(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export type AgingValidation =
  | { ok: true; buckets: AgingBucket[]; map: Map<AgingBucket["bucket"], AgingBucket>; currency: string | null }
  | { ok: false; reason: string; currency: string | null };

/**
 * Validates the complete fixed five-bucket aging contract. Duplicate, unknown
 * or missing buckets, or non-finite figures, are unreadable — never zero.
 */
export function validateAgingPayload(value: unknown): AgingValidation {
  const currency = isRecord(value) ? reportedCurrency(value.currency) : null;
  if (!isRecord(value)) return { ok: false, reason: "aging response is not a record", currency };
  if (!Array.isArray(value.buckets)) return { ok: false, reason: "aging buckets are not a list", currency };
  const map = new Map<AgingBucket["bucket"], AgingBucket>();
  for (const entry of value.buckets) {
    if (!isRecord(entry)) return { ok: false, reason: "aging bucket is not a record", currency };
    const key = entry.bucket as AgingBucket["bucket"];
    if (!AGING_KEYS.includes(key)) return { ok: false, reason: `unknown aging bucket: ${String(entry.bucket)}`, currency };
    if (map.has(key)) return { ok: false, reason: `duplicate aging bucket: ${key}`, currency };
    const amount = finite(entry.amount);
    const invoiceCount = finite(entry.invoice_count);
    if (amount === null || invoiceCount === null || invoiceCount < 0) {
      return { ok: false, reason: `malformed amount or count in bucket: ${key}`, currency };
    }
    map.set(key, { ...(entry as unknown as AgingBucket), amount, invoice_count: invoiceCount });
  }
  const missing = AGING_KEYS.filter((key) => !map.has(key));
  if (missing.length) return { ok: false, reason: `missing aging bucket(s): ${missing.join(", ")}`, currency };
  return { ok: true, buckets: AGING_KEYS.map((key) => map.get(key)!), map, currency };
}

/** Sums the requested buckets only when all of them exist with authoritative amounts. */
export function sumAging(map: Map<AgingBucket["bucket"], AgingBucket> | null, keys: AgingBucket["bucket"][]): number | null {
  if (!map) return null;
  let total = 0;
  for (const key of keys) {
    const bucket = map.get(key);
    if (!bucket || !Number.isFinite(bucket.amount)) return null;
    total += bucket.amount;
  }
  return total;
}

/** Builds the billed/paid monthly series; malformed rows reject the series instead of plotting zero. */
export function payablesSeries(value: unknown): { ok: true; points: { month: string; billed: number; paid: number }[] } | { ok: false; reason: string } {
  if (value === undefined) return { ok: true, points: [] };
  if (!Array.isArray(value)) return { ok: false, reason: "payables_by_month is not a list" };
  const points: { month: string; billed: number; paid: number }[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.month !== "string") return { ok: false, reason: "malformed payables month" };
    const billed = finite(entry.billed);
    const paid = finite(entry.paid);
    if (billed === null || paid === null) return { ok: false, reason: `malformed billed/paid amount for ${entry.month}` };
    points.push({ month: entry.month, billed, paid });
  }
  return { ok: true, points };
}

export type PendingApprovalCount =
  | { available: true; uniqueInvoices: number; steps: number; duplicateSteps: boolean }
  | { available: false; reason: string };

/**
 * Pending approval authority.
 *
 * `GET /approvals` returns the complete set of approval steps routed to the
 * current user (no pagination envelope), so it can support a count only when
 * every row carries a document identity. The approved Workspace overview
 * metric is unique invoices awaiting approval, not raw workflow steps.
 */
export function pendingApprovalSummary(value: unknown): PendingApprovalCount {
  if (!Array.isArray(value)) return { available: false, reason: "approval queue response is not a list" };
  const invoices = new Set<string>();
  const steps = new Set<string>();
  let duplicateSteps = false;
  for (const entry of value) {
    if (!isRecord(entry)) return { available: false, reason: "approval queue contains a malformed row" };
    const documentId = typeof entry.document_id === "string" ? entry.document_id.trim() : "";
    if (!documentId) return { available: false, reason: "approval row is missing its document identity" };
    const stepId = typeof entry.step_id === "string" ? entry.step_id.trim() : "";
    if (stepId) {
      if (steps.has(stepId)) duplicateSteps = true;
      steps.add(stepId);
    }
    invoices.add(documentId);
  }
  return {
    available: true,
    uniqueInvoices: invoices.size,
    steps: value.length,
    duplicateSteps,
  };
}

export type PendingApprovalAmounts =
  | { available: true; entries: { amount: number; currency: string | null }[] }
  | { available: false; reason: string };

/**
 * Pending approval amounts, one entry per invoice.
 *
 * Several approval steps can belong to the same invoice. That is one invoice,
 * so it contributes one amount — but only when every step for it states the
 * same amount and currency. A contradiction is reported as unavailable instead
 * of silently picking one of the figures, and a row without a document identity
 * or an amount fails closed.
 */
export function pendingApprovalAmounts(value: unknown): PendingApprovalAmounts {
  if (!Array.isArray(value)) return { available: false, reason: "approval queue response is not a list" };
  const byDocument = new Map<string, { amount: number; currency: string | null }>();
  for (const entry of value) {
    if (!isRecord(entry)) return { available: false, reason: "approval queue contains a malformed row" };
    const documentId = typeof entry.document_id === "string" ? entry.document_id.trim() : "";
    if (!documentId) return { available: false, reason: "approval row is missing its document identity" };
    const amount = finite(entry.total_amount);
    if (amount === null) return { available: false, reason: "approval row is missing its invoice amount" };
    const currency =
      typeof entry.currency === "string" && entry.currency.trim() !== ""
        ? entry.currency.trim().toUpperCase()
        : null;
    const existing = byDocument.get(documentId);
    if (!existing) {
      byDocument.set(documentId, { amount, currency });
      continue;
    }
    if (Math.abs(existing.amount - amount) > 0.005 || existing.currency !== currency) {
      return { available: false, reason: "approval steps disagree on the invoice amount or currency" };
    }
  }
  return { available: true, entries: Array.from(byDocument.values()) };
}
