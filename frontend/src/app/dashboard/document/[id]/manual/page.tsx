"use client";

// Manual key-from-image extraction workbench — /dashboard/document/[id]/manual
// Approved Stitch frames: 9820ddc5 and e4bf45b7.
import { useParams } from "next/navigation";
import ManualKeyingWorkbench from "@/components/documents/ManualKeyingWorkbench";

export default function ManualKeyingPage() {
  const params = useParams<{ id: string }>();
  const id = Array.isArray(params?.id) ? params.id[0] : params?.id;
  return (
    <>
      <ManualKeyingWorkbench documentId={decodeURIComponent(String(id || ""))} />
    </>
  );
}
