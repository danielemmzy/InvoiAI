import { buildApprovalReviewHref } from "./approvalNavigation.ts";
import { buildExceptionProcessingHref } from "./apExceptionNavigation.ts";

/**
 * Work Queue row navigation: carries the exact exception or approval-step
 * identity plus the current queue view as return context, so Review/Decide
 * opens precisely the selected record and Back restores the queue exactly.
 * Reuses the authoritative builders the standalone exceptions and approvals
 * routes already publish — no second navigation contract.
 */
export function workQueueExceptionHref(exceptionId: string, documentId: string, queueSearch: string): string {
  const returnTo = `/dashboard/work-queue${queueSearch ? `?${queueSearch}` : ""}`;
  return buildExceptionProcessingHref(documentId, exceptionId, returnTo);
}

export function workQueueApprovalHref(stepId: string, documentId: string, queueSearch: string): string {
  const returnTo = `/dashboard/work-queue${queueSearch ? `?${queueSearch}` : ""}`;
  return buildApprovalReviewHref(documentId, stepId, returnTo);
}
