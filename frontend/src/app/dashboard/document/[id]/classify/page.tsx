"use client";

import { useParams } from "next/navigation";

import { ConfirmClassificationBoard } from "@/components/documents/ApBoards";

export default function DocumentClassifyRoute() {
  const params = useParams<{ id: string }>();
  return <ConfirmClassificationBoard documentId={decodeURIComponent(String(params.id || ""))} />;
}
