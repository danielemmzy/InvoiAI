"use client";

import { useParams } from "next/navigation";

import { SupplierCreditsRegisterBoard } from "@/components/supplier-procurement/SupplierCreditBoards";

export default function SupplierCreditsRoute() {
  const params = useParams<{ vendorId: string }>();
  return <SupplierCreditsRegisterBoard vendorId={decodeURIComponent(String(params.vendorId || ""))} />;
}
