"use client";

import { GoodsReceiptForm } from "./GoodsReceiptForm";
import { usePurchaseOrder, usePurchaseOrderReceipts } from "@/hooks/useApprovalsInsightsPO";
import { useVendorDetail } from "@/hooks/useAP";
import { useReceiptAttempt } from "@/hooks/useReceiptAttempt";
import { useAppStore } from "@/store/useAppStore";
import { Icon, errorDetail } from "./ui";

export function RecordGoodsReceiptModal({
  orderId,
  onClose,
  onRecorded,
}: {
  orderId: string | null;
  onClose: () => void;
  onRecorded: (message: string) => void;
}) {
  const order = usePurchaseOrder(orderId);
  const receipts = usePurchaseOrderReceipts(order.data?.id ?? null, Boolean(order.data));
  const vendor = useVendorDetail(order.data?.vendor_id ?? null);
  const workspaceId = useAppStore((s) => s.activeWorkspace?.id);
  // The hub surface honours the same unresolved attempt as the detail page: a
  // second form opened here must resume the stored identity, never mint a new one.
  const attempt = useReceiptAttempt(workspaceId, order.data?.id ?? orderId ?? null);

  if (!orderId) {
    return (
      <div className="sp-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div role="dialog" aria-modal="true" aria-label="Record goods receipt" className="sp-modal" style={{ maxWidth: 560 }}>
          <div className="px-6 py-5 flex items-center justify-between border-b border-[#DCE3F7]">
            <h2 className="sp-title-md text-[#151A32]">Record Goods Receipt (GRN)</h2>
            <button type="button" aria-label="Close dialog" onClick={onClose} className="w-9 h-9 rounded-lg flex items-center justify-center text-[#5D6886] hover:bg-[#F3F2FF]"><Icon name="close" size={20} /></button>
          </div>
          <div className="p-8 text-center space-y-2">
            <Icon name="inventory_2" size={32} className="text-[#5D6886]" />
            <p className="sp-title-md text-[#151A32]">No open purchase orders</p>
            <p className="sp-body-sm text-[#5D6886]">A goods receipt can only be recorded against an open purchase order. Create or reopen a purchase order first.</p>
          </div>
        </div>
      </div>
    );
  }

  if (order.isLoading || receipts.isLoading) {
    return (
      <div className="sp-overlay" role="presentation">
        <div role="dialog" aria-modal="true" aria-busy="true" className="sp-modal" style={{ maxWidth: 560 }}>
          <div className="p-10 text-center space-y-3">
            <Icon name="progress_activity" size={26} className="sp-spin text-[#315CF6]" />
            <p className="sp-body-md text-[#5D6886]">Loading purchase order lines…</p>
          </div>
        </div>
      </div>
    );
  }
  if (order.isError || !order.data) {
    return (
      <div className="sp-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div role="dialog" aria-modal="true" className="sp-modal" style={{ maxWidth: 560 }}>
          <div className="p-8 text-center space-y-3">
            <Icon name="error" size={28} className="text-[#B4232F]" />
            <p className="sp-title-md text-[#151A32]">Unable to open purchase order</p>
            <p className="sp-body-sm text-[#5D6886]">{errorDetail(order.error, "The purchase order could not be loaded for receiving.")}</p>
            <div className="flex justify-center gap-2 pt-2">
              <button type="button" onClick={onClose} className="min-h-[44px] px-4 rounded-lg bg-white border border-[#DCE3F7] sp-label-md">Cancel</button>
              <button type="button" onClick={() => void order.refetch()} className="min-h-[44px] px-4 rounded-lg bg-[#315CF6] text-white sp-label-md">Retry</button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <GoodsReceiptForm
      order={order.data}
      vendorName={vendor.data?.name || "Supplier"}
      receipts={receipts.data ?? []}
      variant="modal"
      modalStyle="hub"
      resumeAttempt={attempt}
      onClose={onClose}
      onSuccess={(receipt, fallbackGrn) => {
        onRecorded(`${receipt.receipt_number || fallbackGrn} recorded for ${order.data?.po_number || "purchase order"}.`);
      }}
    />
  );
}
