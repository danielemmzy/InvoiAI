export type IntakeReviewDecision = "pending" | "accepted" | "declined";

export function getIntakeReviewStatus(
  persistedStatus: string | null | undefined,
  localStatus: IntakeReviewDecision | null,
): IntakeReviewDecision {
  if (persistedStatus === "accepted" || persistedStatus === "declined") {
    return persistedStatus;
  }
  return localStatus ?? "pending";
}

export function canReviewIntakeDocument(
  status: IntakeReviewDecision,
  captureComplete: boolean,
  isSubmitting: boolean,
): boolean {
  return captureComplete && status === "pending" && !isSubmitting;
}
