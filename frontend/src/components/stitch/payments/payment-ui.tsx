"use client";

/**
 * Small presentational helpers and payment-domain constants shared by every
 * Payments screen and dialog. One definition each — page components import
 * these instead of re-declaring them.
 */

import type { PaymentAuthorizationStatus } from "@/api/ap";

export const Icon = ({ name, className = "text-[18px]" }: { name: string; className?: string }) => (
  <span aria-hidden="true" className={`material-symbols-outlined ${className}`}>{name}</span>
);

export function money(value: number | null | undefined, currency?: string | null) {
  if (value == null || Number.isNaN(Number(value))) return "—";
  // An unreported currency is never guessed: the authoritative number is shown
  // and labelled as having no reported currency, instead of being stamped USD.
  const code = (currency ?? "").trim();
  if (!code) {
    return `${Number(value).toLocaleString("en-GB", { maximumFractionDigits: 2 })} (currency not reported)`;
  }
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency: code, maximumFractionDigits: 2 }).format(Number(value));
  } catch {
    return `${code} ${Number(value).toLocaleString("en-GB", { maximumFractionDigits: 2 })}`;
  }
}

export function dateLabel(value: string | null | undefined) {
  if (!value) return "Not set";
  const parsed = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

export function initials(name: string | null | undefined) {
  if (!name) return "—";
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

/** Server-side authorization status → the wording the approved frames use. */
export const STATUS_LABEL: Record<PaymentAuthorizationStatus, string> = {
  authorized: "Ready for Export",
  needs_review: "Needs Review",
  blocked: "Blocked",
  override_required: "Override Required",
};

export const STATUS_TONE: Record<PaymentAuthorizationStatus, string> = {
  authorized: "bg-surface-container-low text-text-secondary",
  needs_review: "bg-warning-bg text-warning-text",
  blocked: "bg-error-bg text-error-text",
  override_required: "bg-error-bg text-error-text",
};

/**
 * Tone used by the Banking Exceptions frame, which draws a cleared row as a
 * success pill rather than the neutral pill the queue frame uses.
 */
export const STATUS_TONE_SUCCESS: Record<PaymentAuthorizationStatus, string> = {
  ...STATUS_TONE,
  authorized: "bg-success-bg text-success-text",
};

/** True when a status row must not be exported, batched or marked paid. */
export function isBlockedStatus(status: PaymentAuthorizationStatus | null | undefined) {
  return status === "blocked" || status === "override_required";
}
