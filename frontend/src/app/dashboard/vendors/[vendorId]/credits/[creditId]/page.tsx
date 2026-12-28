"use client";

import { useParams } from "next/navigation";

import { SupplierCreditDetailBoard } from "@/components/supplier-procurement/SupplierCreditBoards";

export default function SupplierCreditDetailRoute() {
  const params = useParams<{ vendorId: string; creditId: string }>();
  return (
    <SupplierCreditDetailBoard
      vendorId={decodeURIComponent(String(params.vendorId || ""))}
      creditId={decodeURIComponent(String(params.creditId || ""))}
    />
  );
}
