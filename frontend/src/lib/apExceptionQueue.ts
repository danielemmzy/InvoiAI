export type ExceptionQueueStatus = "open" | "in_review" | "escalated";

export interface ExceptionQueueFilters {
  limit?: number;
  cursor?: string;
  status?: ExceptionQueueStatus | "";
  exception_type?: string;
  severity?: string;
  vendor_id?: string;
}

export function buildExceptionQueueQuery(filters: ExceptionQueueFilters): string {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }

  return params.toString();
}
