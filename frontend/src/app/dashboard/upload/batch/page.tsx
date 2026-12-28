"use client";

// Batch ingestion console — /dashboard/upload/batch?ids=a,b,c&name=archive.zip
// Approved Stitch frames: 0cf8a52d plus its drawer family.
// `ids` carries the documents this upload session really submitted, so the
// console never invents a batch that the API did not accept.
import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PageLoading } from "@/components/ui/PageState";
import BatchIngestionView from "@/components/documents/BatchIngestionView";
import BatchReviewBoard from "@/components/documents/BatchReviewBoard";

function BatchConsole() {
  const params = useSearchParams();
  const ids = (params.get("ids") || "").split(",").map((value) => value.trim()).filter(Boolean);
  const name = params.get("name") || undefined;

  if (ids.length === 0) {
    return <div className="ix" style={{ padding: 24 }}>
      <div className="ix-section">
        <h1>No batch selected</h1>
        <p className="ix-panel-sub">Upload a batch from the intake hub to open its ingestion console. The console only lists documents this workspace actually submitted.</p>
        <div className="ix-mfoot-actions">
          <Link href="/dashboard/upload" className="ix-btn ix-btn--primary">Go to Invoice Intake Hub</Link>
        </div>
      </div>
    </div>;
  }

  // The approved board is the default; the full telemetry console stays reachable.
  if (params.get("view") === "telemetry") return <BatchIngestionView ids={ids} batchName={name} />;
  return <BatchReviewBoard ids={ids} batchName={name} />;
}

export default function BatchPage() {
  return (
    <>
      <Suspense fallback={<PageLoading />}>
        <BatchConsole />
      </Suspense>
    </>
  );
}
