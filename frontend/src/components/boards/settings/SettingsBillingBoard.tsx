"use client";

/**
 * SET-10 — Billing and usage (`Settings / Billing`).
 *
 * Approved panel (Premium V3 Screen Review p44 upper): heading + Manage plan,
 * a Billing period filter, four summary cards (Current plan, Documents
 * processed, Remaining allowance, Billing state) and a footer with
 * View billing history / View usage.
 *
 * The UsageSummary contract reports `used`, `limit` and `remaining`. A value
 * the service did not return renders as unavailable — never as zero.
 */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SummaryCard, type SummaryTone } from "@/components/v3";
import { useBilling } from "@/hooks/useBilling";
import { BoardFooter, BoardPage, FilterSelect } from "@/components/boards/BoardKit";

const PERIOD_OPTIONS = [
  { value: "current", label: "Current" },
  { value: "previous", label: "Previous period" },
];

const number = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

export default function BillingUsageBoard() {
  const router = useRouter();
  const { billing, isLoading, isError } = useBilling();
  const [period, setPeriod] = useState("current");

  const usage = billing?.usage;
  const used = number(usage?.used);
  const limit = number(usage?.limit);
  const remaining = number(usage?.remaining);
  const plan = billing?.plan ?? usage?.plan ?? null;

  const processed = used !== null && limit !== null ? `${used} / ${limit}` : used !== null ? String(used) : "Unavailable";
  const remainingFigure = remaining !== null ? String(remaining) : "Unavailable";
  const planFigure = period === "previous" ? "Unavailable" : plan ?? "Unavailable";
  const billingState = isLoading ? "Checking…" : isError ? "Unavailable" : "Active";

  const cards: Array<{ label: string; value: string; tone: SummaryTone; icon: string; note?: string; unavailable?: boolean }> = [
    { label: "Current plan", value: planFigure, tone: "info", icon: "document", note: period === "previous" ? "Previous period is not reported" : undefined },
    { label: "Documents processed", value: processed, tone: "success", icon: "clock", note: limit === null ? "Limit not reported" : undefined, unavailable: isLoading || isError },
    { label: "Remaining allowance", value: remainingFigure, tone: "violet", icon: "wallet", note: remaining === null ? "Revenue value not returned" : undefined, unavailable: isLoading || isError },
    { label: "Billing state", value: billingState, tone: "warning", icon: "wallet", note: "Active / unavailable / managed", unavailable: isLoading || isError },
  ];

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Billing and usage</h1>
          <p className="v3-page-sub">Review key metrics and next steps.</p>
        </div>
        <div className="v3-page-actions">
          <button type="button" className="v3-btn v3-btn--primary" onClick={() => router.push("/dashboard/billing?plan=manage")}>
            Manage plan
          </button>
        </div>
      </div>

      <FilterSelect
        label="Billing period"
        id="billing-period"
        icon="calendar"
        value={period}
        onChange={setPeriod}
        options={PERIOD_OPTIONS}
      />

      <div className="v3-summary-grid">
        {cards.map((card) => (
          <SummaryCard
            key={card.label}
            label={card.label}
            value={card.value}
            tone={card.tone}
            icon={card.icon}
            note={card.note}
            unavailable={card.unavailable}
          />
        ))}
      </div>

      <BoardFooter>
        <Link href="/dashboard/billing?view=history" className="v3-footer-link">View billing history</Link>
        <Link href="/dashboard/billing?view=usage" className="v3-btn v3-btn--secondary v3-board-footer-btn">View usage</Link>
      </BoardFooter>
    </BoardPage>
  );
}
