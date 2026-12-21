"use client";

// Ingestion quarantine and DLQ register — /dashboard/upload/exceptions
// Approved Stitch frames: 61d73617 and the 53ce7253 quarantine log composition.
import { Suspense } from "react";
import { PageLoading } from "@/components/ui/PageState";
import IngestionQuarantineLog from "@/components/documents/IngestionQuarantineLog";

export default function IngestionQuarantinePage() {
  return (
    <>
      <Suspense fallback={<PageLoading />}>
        <IngestionQuarantineLog />
      </Suspense>
    </>
  );
}
