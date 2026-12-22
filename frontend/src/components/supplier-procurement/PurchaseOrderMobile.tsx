"use client";

import type { MatchingReceipt } from "@/api/ap";
import type { PurchaseOrderDetail } from "@/api/purchase-orders";
import type { ReceiptLineDraft } from "./GoodsReceiptForm";
import { isReceiptVoided, receiptUnits } from "@/lib/goodsReceipts";
import {
  PoActivityCard,
  PoActivityRow,
  PoBackButton,
  PoEmptyEvidenceState,
  PoMetricCard,
  PoPageHeader,
  PoPrimaryButton,
  PoRowAction,
  PoStatusPill,
  ReceiptStatusPill,
} from "./PoApprovedViews";
import { Icon, fmtDate, money } from "./ui";

/**
 * Mobile composition of the approved Batch 1 frames (pages 36, 38, 42).
 *
 * The mobile chrome (header, drawer, bottom navigation) belongs to the shared
 * canonical shell and is not rendered here: this component is page content only,
 * so the shell never appears twice.
 */
export function PurchaseOrderMobile({
  order,
  vendorName,
  receipts,
  lines,
  canRecord,
  status,
  onRecord,
  attemptHeld = false,
  onEvidence,
  onAudit,
  onBack,
  evidenceId,
}: {
  order: PurchaseOrderDetail;
  vendorName: string;
  receipts: MatchingReceipt[];
  lines: ReceiptLineDraft[];
  canRecord: boolean;
  status: string;
  onRecord: () => void;
  /** True while an unresolved receipt attempt closes this order to another receipt. */
  attemptHeld?: boolean;
  onEvidence?: (id?: string) => void;
  /** Reaches the same audit dialog desktop opens; without it the row is inert. */
  onAudit?: () => void;
  onBack?: () => void;
  evidenceId?: string;
}) {
  const lane = receipts.filter((r) => !isReceiptVoided(r.status));
  const unitsOrdered = lines.reduce((sum, l) => sum + l.quantityOrdered, 0);
  const unitsReceived = lines.reduce((sum, l) => sum + l.quantityReceived, 0);
  const remaining = Math.max(0, unitsOrdered - unitsReceived);

  // Page 38 on a narrow viewport: one receipt, its accepted quantity and evidence.
  if (evidenceId) {
    const receipt = receipts.find((r) => r.id === evidenceId);
    if (!receipt) {
      return (
        <div className="w-full px-4 py-5 space-y-4 bg-[#F3F6FC] min-h-[calc(100vh-64px)]">
          <PoPageHeader eyebrow="SUPPLIERS AND PURCHASING" title="No receipts recorded" subtitle="An empty evidence list does not say the order is unreceived elsewhere." />
          <PoEmptyEvidenceState title="No receipts in this view" message="Only records returned for this purchase order appear here." />
          {onBack && <PoBackButton label="Back to purchase order" onClick={onBack} />}
        </div>
      );
    }
    const orderedTotal = lines.reduce((sum, l) => sum + l.quantityOrdered, 0) || receiptUnits(receipt);
    const accepted = (receipt.lines ?? []).reduce((sum, l) => sum + Number(l.quantity_accepted ?? l.quantity_received ?? 0), 0);
    const voided = isReceiptVoided(receipt.status);
    return (
      <div className="w-full px-4 py-5 space-y-4 bg-[#F3F6FC] min-h-[calc(100vh-64px)]">
        <PoPageHeader
          eyebrow="SUPPLIERS AND PURCHASING"
          title="PO receipt evidence"
          subtitle="Show the relationship between a receipt, each PO line and its supporting record."
        />
        {onBack && <PoBackButton label="Close" onClick={onBack} />}
        {voided && (
          <p role="status" className="rounded-xl border border-[#B4232F]/25 bg-[#FDF1F2] px-3 py-2 sp-body-sm text-[#B4232F]">
            This receipt has been voided. It is excluded from received, remaining and fulfilment figures.
          </p>
        )}
        <PoActivityCard title="Record and activity">
          <PoActivityRow
            title={`Receipt ${receipt.receipt_number || receipt.id.slice(0, 8)}`}
            subtitle={fmtDate(receipt.received_at || null)}
            trailing={<ReceiptStatusPill status={receipt.status} />}
          />
          <PoActivityRow
            title="Accepted quantity"
            subtitle={`${accepted} of ${orderedTotal} units`}
            trailing={<PoStatusPill label={voided ? "Excluded" : accepted >= orderedTotal ? "Complete" : "Partial"} tone={voided ? "danger" : accepted >= orderedTotal ? "success" : "warning"} />}
          />
          <PoActivityRow title="Supporting evidence" subtitle="Receipt document and line history" trailing={<PoStatusPill label="Not returned" tone="neutral" />} />
        </PoActivityCard>
      </div>
    );
  }

  // Page 36 on a narrow viewport.
  return (
    <div className="w-full px-4 py-5 space-y-4 bg-[#F3F6FC] min-h-[calc(100vh-64px)]">
      <PoPageHeader
        eyebrow="SUPPLIERS AND PURCHASING"
        title="Purchase order detail"
        subtitle="Keep order identity and received quantities visible before receipt actions."
        actions={canRecord ? (
          <PoPrimaryButton onClick={onRecord}>
            <Icon name={attemptHeld ? "refresh" : "add"} size={18} />
            {attemptHeld ? "Check receipt status" : "Record receipt"}
          </PoPrimaryButton>
        ) : undefined}
      />
      <div className="grid grid-cols-2 gap-3">
        <PoMetricCard icon="inventory_2" label="Ordered" value={`${unitsOrdered} units`} sub={`Across ${lines.length} line${lines.length === 1 ? "" : "s"}`} />
        <PoMetricCard icon="check_circle" label="Received" value={`${unitsReceived} units`} sub={`${remaining} still open`} />
      </div>
      <PoActivityCard title="Record and activity">
        <PoActivityRow
          title={order.po_number}
          subtitle={`${vendorName} · ${money(Number(order.amount), order.currency)} ${order.currency}`}
          trailing={<PoStatusPill label={status} tone={status === "Received" ? "success" : status === "Closed" ? "neutral" : "warning"} />}
        />
        <PoActivityRow
          title="Order lines"
          subtitle={`${lines.length} line${lines.length === 1 ? "" : "s"} · compare receipt quantities`}
          trailing={<PoRowAction onClick={() => { if (onEvidence) onEvidence(receipts[0]?.id); }} label="View" />}
        />
        <PoActivityRow
          title="Receipt evidence"
          subtitle={`${lane.length} recorded receipt${lane.length === 1 ? "" : "s"}`}
          trailing={<PoRowAction onClick={() => onEvidence?.(receipts[0]?.id)} />}
        />
        <PoActivityRow
          title="Audit history"
          subtitle="View status changes"
          trailing={onAudit ? <PoRowAction onClick={onAudit} /> : <PoStatusPill label="Summary" tone="neutral" />}
        />
      </PoActivityCard>
    </div>
  );
}
