"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { usePurchaseOrder, usePurchaseOrderReceipts } from "@/hooks/useApprovalsInsightsPO";
import { useVendorDetail } from "@/hooks/useAP";
import { useAppStore } from "@/store/useAppStore";
import { useReceiptAttempt } from "@/hooks/useReceiptAttempt";
import { GoodsReceiptForm } from "./GoodsReceiptForm";
import {
  BoardActionBar,
  BoardPage,
  BoardSecondaryAction,
} from "./BoardKit";
import { PurchaseOrderLoadingState, PurchaseOrderNotFoundState } from "./PurchaseOrderStates";

/**
 * PR-09 Record goods receipt — the approved board page.
 *
 * The body is the existing receipt form in its board layout: the same
 * workspace-scoped attempt identity, the same immutable payload, the same
 * replay and reconciliation rules. This page adds no second submission path.
 */
export function GoodsReceiptCreatePage({ poId }: { poId: string }) {
  const router = useRouter();
  const workspaceId = useAppStore((s) => s.activeWorkspace?.id);
  const order = usePurchaseOrder(poId);
  const receiptsQuery = usePurchaseOrderReceipts(order.data?.id ?? (poId || null), Boolean(poId));
  const vendor = useVendorDetail(order.data?.vendor_id ?? null);
  const attempt = useReceiptAttempt(workspaceId, order.data?.id ?? null);
  const [draftNote, setDraftNote] = useState<string | null>(null);

  // A browser-local draft only. Nothing is written to the workspace until the
  // receipt itself is recorded, and the note says so.
  const draftKey = `invoiai:grn-draft:${workspaceId ?? "none"}:${order.data?.id ?? poId}`;

  if (order.isLoading) return <div className="sp-root"><PurchaseOrderLoadingState /></div>;
  if (order.isError || !order.data) return <div className="sp-root"><PurchaseOrderNotFoundState /></div>;

  const vendorName = (vendor.data as { name?: string } | undefined)?.name || "Supplier";
  const back = `/dashboard/purchase-orders/${encodeURIComponent(poId)}`;

  return (
    <BoardPage
      title="Record goods receipt"
      subtitle="Enter receipt quantities and review the evidence."
      mobileAction={{
        label: "Record receipt · HOLD",
        onClick: () => (document.getElementById("grn-board-form") as HTMLFormElement | null)?.requestSubmit(),
      }}
      footer={
        <BoardActionBar>
          <BoardSecondaryAction onClick={() => router.push(back)}>Cancel</BoardSecondaryAction>
          <BoardSecondaryAction
            onClick={() => {
              try {
                window.localStorage.setItem(draftKey, JSON.stringify({ savedAt: new Date().toISOString() }));
                setDraftNote("Draft kept in this browser only — nothing has been sent to the workspace.");
              } catch {
                setDraftNote("This browser could not keep a draft; nothing has been sent to the workspace.");
              }
            }}
          >
            Save draft
          </BoardSecondaryAction>
          {/* The approved PR-09 board draws the receipt action in the held/quiet
              treatment. It is one real submit control associated with the form —
              never a button nested inside another button. */}
          <BoardSecondaryAction type="submit" form="grn-board-form" note="· HOLD">
            Record receipt
          </BoardSecondaryAction>
        </BoardActionBar>
      }
    >
      {draftNote && (
        <p role="status" className="mb-4 px-3 py-2 rounded-lg bg-[#F4F7FC] border border-[#D9E2F0] text-[14px] leading-[20px] text-[#546484]">
          {draftNote}
        </p>
      )}
      <GoodsReceiptForm
        key={order.data.id}
        variant="board"
        order={order.data}
        vendorName={vendorName}
        receipts={receiptsQuery.data ?? []}
        resumeAttempt={attempt}
        onClose={() => router.push(back)}
        onSuccess={(receipt) => {
          // The evidence board must show the receipt the workspace just confirmed,
          // never the receipt list cached before this attempt (30s staleness).
          void receiptsQuery.refetch();
          router.push(`${back}?evidence=${encodeURIComponent(receipt.id)}`);
        }}
      />
    </BoardPage>
  );
}
