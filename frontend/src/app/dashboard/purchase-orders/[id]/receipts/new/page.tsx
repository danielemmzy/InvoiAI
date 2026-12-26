"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import { GoodsReceiptCreatePage } from "@/components/supplier-procurement/GoodsReceiptCreatePage";
import { PageLoading } from "@/components/ui/PageState";

export default function NewGoodsReceiptRoute() {
  const params = useParams<{ id: string }>();
  return (
    <Suspense fallback={<PageLoading />}>
      <GoodsReceiptCreatePage poId={String(params.id || "")} />
    </Suspense>
  );
}
