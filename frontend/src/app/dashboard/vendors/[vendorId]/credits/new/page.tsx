"use client";

import { useParams } from "next/navigation";

import { RecordSupplierCreditBoard } from "@/components/supplier-procurement/SupplierCreditBoards";

export default function RecordSupplierCreditRoute() {
  const params = useParams<{ vendorId: string }>();
  return <RecordSupplierCreditBoard vendorId={decodeURIComponent(String(params.vendorId || ""))} />;
}
