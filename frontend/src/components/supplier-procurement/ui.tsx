"use client";

import axios from "axios";
import type { CSSProperties, ReactNode } from "react";
import { currencyOrNull, numberOrNull } from "@/lib/financialValues";

export { currencyOrNull };

export function Icon({ name, size = 20, className = "", style, fill }: {
  name: string;
  size?: number;
  className?: string;
  style?: CSSProperties;
  fill?: boolean;
}) {
  return (
    <span
      className={`sp-i ${className}`}
      aria-hidden="true"
      style={{ fontSize: size, ...(fill ? { fontVariationSettings: "'FILL' 1" } : {}), ...style }}
    >
      {name}
    </span>
  );
}

/**
 * A figure whose source could not be read.
 *
 * A register that failed to load is not a register with zero rows, and an
 * unreadable ledger is not a $0.00 balance. Screens pass `readable` and render
 * the unknown marker instead of a number they do not have.
 */
export const UNKNOWN_FIGURE = "—";

export function figure(value: number | string | null | undefined, readable = true): string {
  if (!readable || value === null || value === undefined) return UNKNOWN_FIGURE;
  return String(value);
}

/**
 * Money in a currency the caller supplies. There is no default currency: an unknown currency is
 * never rendered as USD, and a whitespace or malformed amount is never rendered as zero.
 *
 * Delegates the two decisions to `financialValues` (`numberOrNull`, `currencyOrNull`) so the
 * display and the financial payloads cannot disagree.
 */
export function money(value: number | string | null | undefined, currency: string | null | undefined, fallback = "—") {
  const n = numberOrNull(value);
  if (n === null) return fallback;
  const code = currencyOrNull(currency);
  if (!code) {
    return `${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (currency not returned)`;
  }
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: code, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${code} ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
}

/**
 * A finite amount from a workspace answer, or `null`.
 *
 * Missing, blank and non-numeric values are unknown, never zero. Delegates to the shared
 * `financialValues` module so the rule lives in one tested place.
 */
export function readableAmount(value: unknown): number | null {
  return numberOrNull(value);
}

/**
 * Money in a currency that may be unknown.
 *
 * With a code this is `money`. Without one the amount is still shown (grouped, two decimals)
 * and labelled "currency not returned" — no symbol, because the contract did not say which
 * currency the figure is in.
 */
export function moneyIn(
  value: number | string | null | undefined,
  currency: string | null | undefined,
  fallback = "—",
): string {
  return money(value, currency, fallback);
}

export function moneyCompact(value: number | string | null | undefined, currency: string | null | undefined) {
  const n = numberOrNull(value);
  if (n === null) return "—";
  const code = currencyOrNull(currency);
  if (!code) return money(value, currency);
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: code, notation: "compact", maximumFractionDigits: 0 }).format(n);
  } catch {
    return money(value, code);
  }
}

export function fmtDate(value: string | null | undefined, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" }, fallback = "—") {
  if (!value) return fallback;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("en-US", opts);
}

export function fmtDateTime(value: string | null | undefined, fallback = "—") {
  if (!value) return fallback;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export function toDateInput(value: string | null | undefined) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  return d.toISOString().slice(0, 10);
}

export function titleCase(value: string | null | undefined, fallback = "—") {
  if (!value) return fallback;
  return value.replaceAll("_", " ").replaceAll("-", " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function statusTone(status: string | null | undefined) {
  const s = (status || "").toLowerCase();
  if (["paid", "approved", "matched", "verified", "reconciled", "confirmed", "complete", "available", "active", "low", "posted", "reconciled"].some((x) => s.includes(x))) return "success";
  if (["overdue", "rejected", "blocked", "failed", "denied", "critical", "error", "void", "cancelled", "expired"].some((x) => s.includes(x))) return "danger";
  if (["pending", "partially", "awaiting", "open", "review", "warning", "hold", "medium", "draft", "in_progress", "submitted", "processing"].some((x) => s.includes(x))) return "warning";
  return "neutral";
}

export function errorStatus(error: unknown): number | undefined {
  if (axios.isAxiosError(error)) return error.response?.status;
  return (error as { response?: { status?: number } } | null)?.response?.status;
}

export function errorDetail(error: unknown, fallback = "Something went wrong.") {
  if (axios.isAxiosError(error)) {
    const detail = error.response?.data?.detail;
    if (typeof detail === "string" && detail.trim()) return detail;
    if (detail && typeof detail === "object" && typeof (detail as { message?: unknown }).message === "string") return (detail as { message: string }).message;
    if (error.code === "ERR_CANCELED") return fallback;
    if (!error.response) return "We couldn't reach InvoiAI. Check your connection and try again.";
    if (error.response.status >= 500) return "InvoiAI is temporarily unavailable. Please try again shortly.";
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export function isDenied(error: unknown) {
  return errorStatus(error) === 403;
}

export function metaString(metadata: Record<string, unknown> | null | undefined, ...keys: string[]): string | null {
  if (!metadata) return null;
  for (const key of keys) {
    const v = metadata[key];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return null;
}

export function metaNumber(metadata: Record<string, unknown> | null | undefined, ...keys: string[]): number | null {
  if (!metadata) return null;
  for (const key of keys) {
    const v = metadata[key];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
}

export function metaArray<T = Record<string, unknown>>(metadata: Record<string, unknown> | null | undefined, ...keys: string[]): T[] {
  if (!metadata) return [];
  for (const key of keys) {
    const v = metadata[key];
    if (Array.isArray(v)) return v as T[];
  }
  return [];
}

export function Pill({ tone = "neutral", children, className = "" }: { tone?: "neutral" | "success" | "warning" | "danger" | "primary"; children: ReactNode; className?: string }) {
  const tones: Record<string, string> = {
    neutral: "bg-[#F3F2FF] text-[#5D6886]",
    success: "bg-[#EFFAF4] text-[#0F6B4A]",
    warning: "bg-[#FFF8E8] text-[#8A5A00]",
    danger: "bg-[#FDF1F2] text-[#B4232F]",
    primary: "bg-[#ECECFF] text-[#0040DB]",
  };
  return <span className={`sp-pill ${tones[tone] ?? tones.neutral} ${className}`}>{children}</span>;
}

export function Breadcrumb({ items }: { items: Array<{ label: string; href?: string }> }) {
  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-2 sp-body-sm text-[#5D6886]">
      {items.map((item, i) => (
        <span key={`${item.label}-${i}`} className="inline-flex items-center gap-2">
          {i > 0 && <Icon name="chevron_right" size={16} className="text-[#5D6886]" />}
          {item.href ? (
            <a href={item.href} className="hover:text-[#0040DB] transition-colors">{item.label}</a>
          ) : (
            <span className="text-[#151A32] font-medium">{item.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

export function CenteredStateCard({
  icon,
  iconTone = "error",
  title,
  children,
  actions,
  eyebrow,
  as = "h1",
}: {
  icon: string;
  iconTone?: "error" | "warning" | "neutral";
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  eyebrow?: string;
  as?: "h1" | "h2";
}) {
  const toneClass = iconTone === "error"
    ? "bg-[#FDF1F2] text-[#B4232F]"
    : iconTone === "warning"
      ? "bg-[#FFF8E8] text-[#8A5A00]"
      : "bg-[#F3F2FF] text-[#5D6886]";
  const Heading = as;
  return (
    <section className="w-full max-w-[460px] bg-white border border-[#DCE3F7] rounded-2xl p-8 shadow-[0_1px_2px_rgba(16,21,45,0.06)] flex flex-col items-center text-center" role="alert">
      <div className={`w-14 h-14 rounded-full flex items-center justify-center mb-5 ${toneClass}`}>
        <Icon name={icon} size={28} />
      </div>
      {eyebrow && <div className="sp-label-sm uppercase tracking-wider text-[#5D6886] mb-2">{eyebrow}</div>}
      <Heading className="sp-headline-sm text-[#151A32] mb-2">{title}</Heading>
      {children && <div className="sp-body-md text-[#5D6886] mb-7">{children}</div>}
      {actions && <div className="flex items-center justify-center gap-3 w-full">{actions}</div>}
    </section>
  );
}
