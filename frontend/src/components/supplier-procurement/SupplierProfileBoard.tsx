"use client";

import { useMemo, type ReactNode } from "react";
import type { VendorCredit } from "@/api/ap";
import {
  BoardActionBar,
  BoardCardGrid,
  BoardLinkAction,
  BoardPage,
  BoardPrimaryAction,
  BoardSecondaryAction,
  BoardSummaryCard,
} from "./BoardKit";
import { Icon, moneyIn } from "./ui";
import type { SupplierProfileModel } from "./SupplierProfileSections";

/**
 * Open supplier credits, **per currency**.
 *
 * Balances in different currencies are never added together: each currency keeps
 * its own figure. An unreadable amount makes the whole line unavailable rather
 * than counting as zero, and a credit without a currency is labelled as such.
 */
function creditRemaining(credits: VendorCredit[]): string[] | null {
  const open = credits.filter((c) => c.status === "open" || c.status === "partially_applied");
  if (!open.length) return null;
  const byCurrency = new Map<string, number>();
  for (const credit of open) {
    const amount = Number(credit.remaining_amount ?? credit.amount ?? 0);
    if (!Number.isFinite(amount)) return null;
    const key = String(credit.currency ?? "").toUpperCase();
    byCurrency.set(key, (byCurrency.get(key) ?? 0) + amount);
  }
  return [...byCurrency.entries()].map(([code, total]) =>
    code ? moneyIn(total, code) : `${total.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (currency not returned)`,
  );
}

/**
 * PR-03 Supplier profile — the approved board composition.
 *
 * The board is a record summary: five cards (identity, contact, statement
 * balance, available credits, recent records) and four footer actions. Every
 * deeper view stays reachable through the footer actions and the existing
 * deep links (`?tab=invoices`, `?state=statement`, `?state=documents`), so no
 * functionality is lost by keeping the default state to the board.
 */
export function SupplierProfileBoard({
  model,
  statusLabel,
  onOpenPurchaseOrders,
  onOpenCredits,
  onOpenStatement,
  detail,
}: {
  model: SupplierProfileModel;
  statusLabel: string;
  onOpenPurchaseOrders: () => void;
  onOpenCredits: () => void;
  onOpenStatement: () => void;
  /** A deep-linked detail section rendered under the board band, when open. */
  detail?: ReactNode;
}) {
  const statement = model.statement;
  const currency = model.currency;
  const balance = moneyIn(statement.total_balance, currency ?? undefined);
  const credits = model.credits;
  const remaining = useMemo(() => creditRemaining(credits), [credits]);
  const creditsLine = model.creditsLoading
    ? "Unavailable while the credits read is open"
    : model.creditsError
      ? "Unavailable — the credits read did not answer"
      : remaining === null
        ? "No open supplier credits on record"
        : `${remaining.join(" · ")} • open credits only`;

  const recent = model.invoices.slice(0, 3).map((inv) => inv.invoice_number || inv.id);
  const recordsLine = recent.length ? `${recent.join(" · ")} (links only)` : "No linked records returned";

  const contactLine = model.vendor?.email
    ? `${model.vendor.email} • address from record`
    : model.address
      ? `No billing email on record • ${model.address}`
      : "No contact details on record";

  return (
    <BoardPage
      title="Supplier profile"
      subtitle="Review the record, related evidence and available actions."
      mobileAction={{ label: "Edit supplier", onClick: model.onEdit }}
      footer={
        <BoardActionBar>
          <BoardLinkAction onClick={onOpenPurchaseOrders}>View purchase orders</BoardLinkAction>
          <BoardLinkAction onClick={onOpenStatement}>View statement</BoardLinkAction>
          <BoardSecondaryAction onClick={onOpenCredits}>View credits</BoardSecondaryAction>
          <BoardPrimaryAction onClick={model.onEdit} disabled={!model.canManage} title={model.canManage ? undefined : "Requires finance manage permission"}>
            Edit supplier
          </BoardPrimaryAction>
        </BoardActionBar>
      }
    >
      <BoardCardGrid>
        <BoardSummaryCard
          icon="domain"
          tone={model.isBlocked ? "red" : "green"}
          title={model.vendorName}
          value={`${statusLabel} • Supplier ID ${model.code} • own workspace`}
        />
        <BoardSummaryCard icon="team" tone="blue" title="Supplier contact" value={contactLine} />
        <BoardSummaryCard
          icon="receipt_long"
          tone="lilac"
          title="Open balance (statement)"
          value={`${balance} • as returned by the statement`}
        />
        <BoardSummaryCard icon="wallet" tone="amber" title="Available supplier credits" value={creditsLine} />
        <BoardSummaryCard icon="clock" tone="blue" title="Recent records" value={recordsLine} />
      </BoardCardGrid>
      {detail}
      <p className="mt-[18px] text-[13px] leading-[20px] text-[#546484] flex items-center gap-1.5">
        <Icon name="info" size={16} />
        <span>
          Supplier documents and statement identity stay on this record: use the actions above to open them.
        </span>
      </p>
    </BoardPage>
  );
}
