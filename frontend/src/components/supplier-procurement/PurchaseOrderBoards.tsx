"use client";

import type { ReactNode } from "react";
import type { MatchingReceipt } from "@/api/ap";
import {
  BoardActionBar,
  BoardCardGrid,
  BoardLinkAction,
  BoardPage,
  BoardPrimaryAction,
  BoardSecondaryAction,
  BoardSummaryCard,
} from "./BoardKit";
import { moneyIn, titleCase } from "./ui";

/**
 * PR-07D Purchase order detail and PR-10 Receipt evidence and details — the
 * approved board compositions.
 *
 * Both boards are record summaries: a small card grid over the record identity
 * and two to four footer actions. Everything the screens already support (the
 * attempt-recovery banners, the order-lines table, the audit dialog, the record
 * receipt form and the mobile views) stays reachable from here — the desktop
 * default state is the board.
 */

export interface PoMetricFigures {
  unitsOrdered: number;
  unitsReceived: number;
  receivedValue: number;
  receivedPriced: boolean;
}

export function PurchaseOrderDetailBoard({
  poNumber,
  vendorName,
  currency,
  amount,
  statusLabel,
  metrics,
  linesCount,
  receipts,
  linkedInvoices,
  remainingText,
  onEdit,
  onReviewAdvance,
  onOpenReceipts,
  onRecordReceipt,
  recordDisabled,
  recordTitle,
  banners,
}: {
  poNumber: string;
  vendorName: string;
  currency: string | null;
  amount: number | null;
  statusLabel: string;
  metrics: PoMetricFigures;
  linesCount: number;
  receipts: MatchingReceipt[];
  linkedInvoices: string[];
  remainingText: string;
  onEdit: () => void;
  onReviewAdvance: () => void;
  onOpenReceipts: () => void;
  onRecordReceipt: () => void;
  recordDisabled?: boolean;
  recordTitle?: string;
  /** Recovery, denial and success banners render above the card grid. */
  banners?: ReactNode;
}) {
  const active = receipts.filter((r) => String(r.status ?? "").toLowerCase() !== "voided" && String(r.status ?? "").toLowerCase() !== "cancelled");
  const receivedLine = `${metrics.unitsReceived} accepted / ${metrics.unitsOrdered} ordered; ${remainingText}`;
  const records = [
    ...active.slice(0, 3).map((r) => `${r.receipt_number ?? r.id} (${r.lines?.reduce((s, l) => s + Number(l.quantity_accepted ?? l.quantity_received ?? 0), 0) ?? 0})`),
    ...linkedInvoices.slice(0, 3).map((ref) => `${ref} (linked)`),
  ];
  const amountText = amount === null ? "Amount unavailable" : moneyIn(amount, currency ?? undefined);
  const description = linesCount === 1 ? "1 line" : `${linesCount} lines`;

  return (
    <BoardPage
      title="Purchase order detail"
      subtitle="Review the record, related evidence and available actions."
      mobileAction={{
        label: "Record goods receipt · HOLD",
        onClick: onRecordReceipt,
        disabled: recordDisabled,
        title: recordTitle,
      }}
      // The desktop bar's `View receipt register` is the only route to a recorded
      // receipt's evidence and audit record. At 390px that bar is hidden, so the
      // same destination stays reachable as the shell's second control.
      mobileSecondary={{ label: "Receipts", onClick: onOpenReceipts }}
      footer={
        <BoardActionBar>
          <BoardLinkAction onClick={onReviewAdvance}>Review supplier advance</BoardLinkAction>
          <BoardLinkAction onClick={onEdit}>Edit purchase order</BoardLinkAction>
          <BoardSecondaryAction onClick={onOpenReceipts}>View receipt register</BoardSecondaryAction>
          {/* The approved PR-07D board draws the fourth control in the held/quiet
              treatment, never as a cobalt primary. It stays disabled while the
              attempt is unresolved or the permission is missing, so a held
              action cannot dispatch a mutation. */}
          <BoardSecondaryAction onClick={onRecordReceipt} disabled={recordDisabled} title={recordTitle} note="· HOLD">
            Record goods receipt
          </BoardSecondaryAction>
        </BoardActionBar>
      }
    >
      {banners}
      <BoardCardGrid>
        <BoardSummaryCard
          icon="shopping_bag"
          tone="blue"
          title={`${poNumber} • ${vendorName}`}
          value={`${description} • ${amountText} • ${titleCase(statusLabel, "status unavailable")}`}
        />
        <BoardSummaryCard
          icon="inventory_2"
          tone={metrics.unitsReceived > 0 ? "green" : "neutral"}
          title="Quantity received"
          value={receivedLine}
        />
        <BoardSummaryCard
          icon="link"
          tone="blue"
          title="Linked records"
          value={records.length ? records.join(" • ") : "No linked receipts or invoices returned"}
        />
        <BoardSummaryCard
          icon="pending_actions"
          tone="amber"
          title="Open commitment"
          value="Per-currency authoritative remainder; unavailable if incomplete"
        />
      </BoardCardGrid>
    </BoardPage>
  );
}

export function ReceiptEvidenceBoard({
  grnNumber,
  poNumber,
  receivedQty,
  acceptedQty,
  rejectedQty,
  evidenceName,
  allocatedText,
  onBack,
  onVoid,
  voidDisabled,
  voidTitle,
  onOpenPurchaseOrder,
  onOpenInvoice,
  invoiceDisabled,
  banners,
}: {
  grnNumber: string;
  poNumber: string;
  receivedQty: number;
  acceptedQty: number;
  rejectedQty: number;
  evidenceName: string | null;
  allocatedText: string;
  onBack: () => void;
  onVoid: () => void;
  voidDisabled?: boolean;
  voidTitle?: string;
  onOpenPurchaseOrder: () => void;
  onOpenInvoice: () => void;
  invoiceDisabled?: boolean;
  banners?: ReactNode;
}) {
  return (
    <BoardPage
      title="Receipt evidence and details"
      subtitle="Review the record, related evidence and available actions."
      mobileAction={{ label: "Open linked invoice", onClick: onOpenInvoice }}
      // At 390px the desktop action bar is hidden, so the receipt's audit record
      // stays reachable through the shell's own secondary control.
      mobileSecondary={{ label: "Audit", onClick: onVoid }}
      footer={
        <BoardActionBar>
          <BoardLinkAction onClick={onBack}>Back</BoardLinkAction>
          <BoardLinkAction onClick={onVoid} disabled={voidDisabled}>Void receipt</BoardLinkAction>
          <BoardSecondaryAction onClick={onOpenPurchaseOrder}>Open purchase order</BoardSecondaryAction>
          <BoardPrimaryAction onClick={onOpenInvoice} disabled={invoiceDisabled} title={voidTitle}>
            Open linked invoice
          </BoardPrimaryAction>
        </BoardActionBar>
      }
    >
      {banners}
      <BoardCardGrid>
        <BoardSummaryCard
          icon="local_shipping"
          tone="green"
          title={`${grnNumber} • ${poNumber}`}
          value={`${receivedQty} received / ${acceptedQty} accepted / ${rejectedQty} rejected`}
        />
        <BoardSummaryCard
          icon="description"
          tone="blue"
          title="Evidence"
          value={evidenceName ? `${evidenceName} • authorized preview` : "No supporting document returned"}
        />
        <BoardSummaryCard icon="rule" tone="lilac" title="Allocation status" value={allocatedText} />
      </BoardCardGrid>
    </BoardPage>
  );
}
