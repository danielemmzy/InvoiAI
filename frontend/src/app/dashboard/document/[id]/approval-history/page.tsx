"use client";

import { useParams } from "next/navigation";

import { ApprovalHistoryBoard } from "@/components/documents/ApBoards";

export default function DocumentApprovalHistoryRoute() {
  const params = useParams<{ id: string }>();
  return <ApprovalHistoryBoard documentId={decodeURIComponent(String(params.id || ""))} />;
}
