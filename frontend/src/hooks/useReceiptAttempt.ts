"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  receiptAttemptSnapshot,
  serverReceiptAttemptSnapshot,
  subscribeReceiptAttempts,
  type PendingReceiptAttempt,
} from "@/lib/receiptAttemptStore";

/**
 * The unresolved receipt attempt for one workspace and purchase order.
 *
 * Subscribes to the attempt store instead of copying it into component state, so
 * a reopened page, another tab or a cleared attempt is reflected without an
 * effect that writes state on mount.
 */
export function useReceiptAttempt(workspaceId: string | null | undefined, purchaseOrderId: string | null | undefined): PendingReceiptAttempt | null {
  const getSnapshot = useCallback(
    () => receiptAttemptSnapshot(workspaceId, purchaseOrderId),
    [workspaceId, purchaseOrderId],
  );
  return useSyncExternalStore(subscribeReceiptAttempts, getSnapshot, serverReceiptAttemptSnapshot);
}
