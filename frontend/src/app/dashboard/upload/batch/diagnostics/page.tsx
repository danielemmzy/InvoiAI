"use client";

// Batch parser-exception diagnostics — /dashboard/upload/batch/diagnostics?ids=a,b&name=x&doc=y
// Approved Stitch frame 47ead7e4. `ids` carries the documents this upload session
// really submitted, so the diagnostic never describes a batch the API did not accept.
import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PageLoading } from "@/components/ui/PageState";
import BatchDiagnosticsView from "@/components/documents/BatchDiagnosticsView";

function DiagnosticsSurface() {
  const params = useSearchParams();
  const ids = (params.get("ids") || "").split(",").map((value) => value.trim()).filter(Boolean);
  const name = params.get("name") || undefined;
  const doc = params.get("doc") || undefined;

  if (ids.length === 0) {
    return <div className="ix" style={{ padding: 24 }}>
      <div className="ix-section">
        <h1>No batch selected</h1>
        <p className="ix-panel-sub">Open the diagnostics from a batch console. The surface only describes documents this workspace actually submitted.</p>
        <div className="ix-mfoot-actions">
          <Link href="/dashboard/upload" className="ix-btn ix-btn--primary">Go to Invoice Intake Hub</Link>
        </div>
      </div>
    </div>;
  }

  return <BatchDiagnosticsView ids={ids} batchName={name} focusedId={doc} />;
}

export default function BatchDiagnosticsPage() {
  return (
    <>
      <Suspense fallback={<PageLoading />}>
        <DiagnosticsSurface />
      </Suspense>
    </>
  );
}
