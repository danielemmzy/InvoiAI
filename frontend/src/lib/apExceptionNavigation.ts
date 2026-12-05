export function buildExceptionProcessingHref(
  documentId: string,
  exceptionId: string,
  returnTo: string,
): string {
  const query = new URLSearchParams({
    exceptionId,
    returnTo,
    returnLabel: "AP exceptions",
  });

  return `/dashboard/document/${encodeURIComponent(documentId)}/ap-processing?${query.toString()}`;
}
