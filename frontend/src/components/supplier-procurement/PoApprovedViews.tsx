"use client";

import type { ReactNode } from "react";
import { Icon } from "./ui";
import { receiptStatusMeta, type ReceiptStatusMeta } from "@/lib/goodsReceipts";

/**
 * Approved Batch 1 procurement presentation (design authority:
 * `docs/product-audit/design-authority/batch-1/InvoiAI - Consistent Customer Desktop.pdf`,
 * pages 36, 38, 39 and 42 — rendered under `.../rendered/`).
 *
 * Geometry, type and colour are taken from those frames: page background
 * #F3F6FC, white cards with #E9EEF7 hairlines, accent #234EDC, neutral pill
 * #EAF0FF, recorded pill #E4F5ED, and the existing `sp-*` type tokens
 * (sp-headline-lg / sp-title-md / sp-title-sm / sp-body-sm / sp-label-sm).
 */

const PILL_STYLE: Record<ReceiptStatusMeta["tone"], string> = {
  success: "bg-[#E4F5ED] text-[#0F6B4A]",
  warning: "bg-[#EAF0FF] text-[#234EDC]",
  danger: "bg-[#FDF1F2] text-[#B4232F]",
  neutral: "bg-[#F0F2F8] text-[#3E4863]",
};

export function PoStatusPill({ label, tone }: { label: string; tone: ReceiptStatusMeta["tone"] }) {
  return (
    <span className={`inline-flex items-center h-[22px] px-2.5 rounded-full sp-label-sm uppercase whitespace-nowrap ${PILL_STYLE[tone]}`}>
      {label}
    </span>
  );
}

export function ReceiptStatusPill({ status }: { status: string | null | undefined }) {
  const meta = receiptStatusMeta(status);
  return <PoStatusPill label={meta.label} tone={meta.tone} />;
}

/** Page header: eyebrow, title, one sentence, actions on the right. */
export function PoPageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <p className="sp-label-sm uppercase text-[#5D6886]">{eyebrow}</p>
        <h1 className="sp-headline-lg text-[#151A32] mt-1.5">{title}</h1>
        <p className="sp-body-sm text-[#5D6886] mt-1.5 max-w-[540px]">{subtitle}</p>
      </div>
      {actions ? <div className="flex items-center gap-2 shrink-0">{actions}</div> : null}
    </header>
  );
}

export function PoPrimaryButton({ children, onClick, disabled, title, describedBy }: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  describedBy?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-describedby={describedBy}
      className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-[10px] bg-[#234EDC] text-white sp-title-sm hover:bg-[#1B3FB8] disabled:opacity-50 disabled:cursor-not-allowed"
    >
      {children}
    </button>
  );
}

export function PoSecondaryButton({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-[10px] bg-white border border-[#DCE3F7] text-[#151A32] sp-title-sm hover:bg-[#F7FAFF] disabled:opacity-50"
    >
      {children}
    </button>
  );
}

/** The compact metric card used twice per screen (page 36 / 38). */
export function PoMetricCard({ icon, label, value, sub }: { icon: string; label: string; value: string; sub: string }) {
  return (
    <section className="bg-white rounded-2xl border border-[#E9EEF7] shadow-[0_1px_2px_rgba(16,21,45,0.04)] p-4">
      <Icon name={icon} size={18} className="text-[#234EDC]" />
      <p className="sp-label-sm uppercase text-[#5D6886] mt-3">{label}</p>
      <p className="sp-financial-lg text-[#151A32] mt-0.5 tabular-nums">{value}</p>
      <p className="sp-body-sm text-[#5D6886] mt-0.5">{sub}</p>
    </section>
  );
}

/** "Record and activity" card: a title, then hairline-separated rows. */
export function PoActivityCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="bg-white rounded-2xl border border-[#E9EEF7] shadow-[0_1px_2px_rgba(16,21,45,0.04)] overflow-hidden">
      <h2 className="sp-title-md text-[#151A32] px-4 py-3.5">{title}</h2>
      <div className="divide-y divide-[#E9EEF7] border-t border-[#E9EEF7]">{children}</div>
    </section>
  );
}

export function PoActivityRow({
  title,
  subtitle,
  trailing,
  tone,
}: {
  title: ReactNode;
  subtitle: ReactNode;
  trailing?: ReactNode;
  tone?: "muted";
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3 min-h-[56px]">
      <div className="min-w-0">
        <p className={`sp-title-sm truncate ${tone === "muted" ? "text-[#5D6886] line-through" : "text-[#151A32]"}`}>{title}</p>
        <p className="sp-body-sm text-[#5D6886] line-clamp-2 break-words">{subtitle}</p>
      </div>
      {trailing ? <div className="shrink-0">{trailing}</div> : null}
    </div>
  );
}

/** The small "View" control that trails an activity row. */
export function PoRowAction({ label = "View", onClick, expanded, controls }: {
  label?: string;
  onClick: () => void;
  expanded?: boolean;
  controls?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={expanded}
      aria-controls={controls}
      className="inline-flex items-center h-[26px] px-2.5 rounded-lg bg-[#F7FAFF] border border-[#E9EEF7] text-[#234EDC] sp-label-sm uppercase hover:bg-[#EAF0FF]"
    >
      {label}
    </button>
  );
}

/** Page-42 empty state: an empty evidence list says nothing about the order. */
export function PoEmptyEvidenceState({ title, message, chip = "No data" }: { title: string; message: string; chip?: string }) {
  return (
    <section className="bg-white rounded-2xl border border-[#E9EEF7] px-6 py-14 text-center">
      <h2 className="sp-title-md text-[#151A32]">{title}</h2>
      <p className="sp-body-sm text-[#5D6886] mt-2 max-w-[420px] mx-auto">{message}</p>
      <span className="inline-flex items-center h-[22px] px-2.5 mt-4 rounded-full bg-[#F7FAFF] border border-[#E9EEF7] sp-label-sm uppercase text-[#5D6886]">{chip}</span>
    </section>
  );
}

export function PoBackButton({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-[10px] bg-white border border-[#DCE3F7] text-[#151A32] sp-title-sm hover:bg-[#F7FAFF] disabled:opacity-50"
    >
      <Icon name="arrow_back" size={18} />
      {label}
    </button>
  );
}
