/**
 * Build a read receipt from the identity a payment-instruction query was
 * *issued* under.
 *
 * The origin travels with the answer (see `usePaymentInstructions`), so a
 * delayed response or a cache hit from an earlier epoch keeps its own
 * workspace, epoch, principal and document. This module refuses to build a
 * receipt when the origin is missing or disagrees with the live scope: an
 * ambiguous origin is not evidence.
 *
 * Pure module: no React, no requests.
 */

import type { ReadbackReceipt, ReadbackInstruction } from "./paymentSubmit.ts";

export interface OriginLike {
  principalId: string | null;
  workspaceId: string | null;
  workspaceEpoch: number;
  documentId: string;
  requestedAt: number;
}

export interface LiveScope {
  principalId: string | null;
  workspaceId: string | null;
  workspaceEpoch: number;
  documentId: string | null;
}

export type OriginVerdict =
  | { ok: true; receipt: ReadbackReceipt }
  | { ok: false; reason: "missing" | "document" | "workspace" | "principal" | "epoch" | "stale" };

export function receiptFromOrigin(
  origin: OriginLike | null | undefined,
  scope: LiveScope,
  instructions: readonly ReadbackInstruction[],
): OriginVerdict {
  if (!origin) return { ok: false, reason: "missing" };
  if (!origin.principalId || !origin.workspaceId || !origin.documentId) return { ok: false, reason: "missing" };
  if (scope.documentId && origin.documentId !== scope.documentId) return { ok: false, reason: "document" };
  if (origin.workspaceId !== scope.workspaceId) return { ok: false, reason: "workspace" };
  if (origin.principalId !== scope.principalId) return { ok: false, reason: "principal" };
  // An answer issued in an earlier epoch belongs to a workspace view this
  // screen no longer shows.
  if (origin.workspaceEpoch !== scope.workspaceEpoch) return { ok: false, reason: "epoch" };
  if (!Number.isFinite(origin.requestedAt) || origin.requestedAt <= 0) return { ok: false, reason: "stale" };
  return {
    ok: true,
    receipt: {
      principalId: origin.principalId,
      workspaceId: origin.workspaceId,
      workspaceEpoch: origin.workspaceEpoch,
      documentId: origin.documentId,
      readAt: origin.requestedAt,
      readable: true,
      complete: true,
      instructions,
    },
  };
}
