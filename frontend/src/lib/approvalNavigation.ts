export function buildApprovalReviewHref(
  documentId: string,
  stepId: string,
  returnTo: string,
  returnLabel = "Approvals",
): string {
  const query = new URLSearchParams({
    approvalStep: stepId,
    returnTo,
    returnLabel,
  });

  return `/dashboard/document/${encodeURIComponent(documentId)}/ap-processing?${query.toString()}`;
}
