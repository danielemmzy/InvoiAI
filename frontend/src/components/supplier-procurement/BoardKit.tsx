"use client";

import type { ReactNode } from "react";
import { Button, ButtonLink, PageHeader, SummaryCard } from "@/components/v3";
import { MobileActionBar } from "@/components/stitch/MobileChrome";
import "./procurement-boards.css";

/**
 * Procurement family composition over the canonical V3 primitives.
 *
 * This file does not declare a design system: every control is the canonical
 * primitive from `@/components/v3`, and the family measurements it adds live in
 * `procurement-boards.css` on `var(--v3-*)` tokens only. Screens compose these
 * helpers; they never introduce a second button, field, badge or card.
 */

export type BoardTone = "green" | "blue" | "lilac" | "amber" | "red" | "neutral";

/** Board tone → canonical badge tone. */
const TONE: Record<BoardTone, "success" | "info" | "violet" | "warning" | "error" | "neutral"> = {
  green: "success",
  blue: "info",
  lilac: "violet",
  amber: "warning",
  red: "error",
  neutral: "neutral",
};

/**
 * One board page: canonical `PageHeader` (route `<h1>` + subtitle + right-hand
 * actions), the content column and the optional bottom action bar.
 */
export function BoardPage({
  title,
  subtitle,
  action,
  footer,
  mobileAction,
  mobileSecondary,
  children,
}: {
  title: string;
  subtitle?: string;
  /** Top-right control rendered on the heading row (e.g. `Add supplier`). */
  action?: ReactNode;
  /** Action bar pinned to the bottom of the frame (desktop reference frame). */
  footer?: ReactNode;
  /**
   * The approved mobile panels carry the shell's own fixed action bar — the
   * page's primary action plus the `More` disclosure — instead of the desktop
   * bar. It is the shared shell component (`v3m-actionwrap`), never a family
   * copy, so the mobile chrome keeps one geometry everywhere.
   */
  mobileAction?: {
    label: string;
    href?: string;
    onClick?: () => void;
    disabled?: boolean;
    title?: string;
  };
  /**
   * The mobile action bar's second control. Omitted, it is the shell's own `More`
   * disclosure (the navigation drawer). A board that owns a second real action at
   * 390px passes it here instead of hiding that action behind a desktop-only bar.
   */
  mobileSecondary?: { label: string; href?: string; onClick?: () => void };
  children: ReactNode;
}) {
  return (
    <div className="sp-board">
      <main className="sk-canvas sp-board-canvas">
        <PageHeader title={title} subtitle={subtitle} actions={action} />
        <div className="sp-board-body">{children}</div>
      </main>
      {footer}
      {mobileAction ? <MobileActionBar primary={mobileAction} secondary={mobileSecondary} /> : null}
    </div>
  );
}

/**
 * The board's record card: canonical `SummaryCard`. `line` renders the record
 * line (a sentence) where the canonical card carries a figure.
 */
export function BoardSummaryCard({
  icon,
  tone = "blue",
  title,
  value,
  figure,
}: {
  icon: string;
  tone?: BoardTone;
  title: string;
  /** The record line or figure the card states. */
  value: string;
  /** True for a summary figure (PR-01 / PR-08), false for a record line. */
  figure?: boolean;
}) {
  const badged = TONE[tone];
  return (
    <div className={figure ? `sp-card--figure sp-card--figure--${badged}` : undefined}>
      <SummaryCard label={title} value={value} tone={badged} icon={icon} />
    </div>
  );
}

/** Two-column board card grid (556.8px columns, 14px gutter). */
export function BoardCardGrid({ children }: { children: ReactNode }) {
  return <div className="sp-card-grid">{children}</div>;
}

/** The 76px action bar at the bottom of the board. */
export function BoardActionBar({ children }: { children: ReactNode }) {
  return (
    <div className="sp-action-bar">
      <div className="sp-action-bar-inner">{children}</div>
    </div>
  );
}

/** Text-only board action (no box in the approved panels). */
export function BoardLinkAction({
  children,
  onClick,
  href,
  disabled,
}: {
  children: ReactNode;
  onClick?: () => void;
  href?: string;
  disabled?: boolean;
}) {
  if (href && !disabled) {
    return (
      <ButtonLink href={href} variant="ghost">
        {children}
      </ButtonLink>
    );
  }
  return (
    <Button type="button" variant="ghost" onClick={onClick} disabled={disabled}>
      {children}
    </Button>
  );
}

/** Secondary board action: white bordered button (the approved HOLD treatment). */
export function BoardSecondaryAction({
  children,
  onClick,
  disabled,
  title,
  note,
  type = "button",
  form,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  title?: string;
  /** The board's HOLD mark, when the action carries one. */
  note?: string;
  type?: "button" | "submit";
  /** Associates a submit control with its form when it lives outside the form. */
  form?: string;
}) {
  return (
    <Button
      type={type}
      variant="secondary"
      onClick={onClick}
      disabled={disabled}
      title={title}
      form={form}
    >
      <span>{children}</span>
      {note ? <span className="sp-hold-note">{note}</span> : null}
    </Button>
  );
}

/** Primary board action. `note` renders the board's HOLD mark. */
export function BoardPrimaryAction({
  children,
  onClick,
  disabled,
  title,
  note,
  type = "button",
  form,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  title?: string;
  note?: string;
  type?: "button" | "submit";
  /**
   * Associates the primary control with its form when the action bar lives
   * outside the `<form>`. Without this passthrough a board had to nest its own
   * `<button>` inside this one, which is invalid HTML: the browser closes the
   * outer button, and React reports the repaired tree as a hydration mismatch.
   */
  form?: string;
}) {
  return (
    <Button
      type={type}
      variant="primary"
      onClick={onClick}
      disabled={disabled}
      title={title}
      form={form}
    >
      <span>{children}</span>
      {note ? <span className="sp-hold-note">{note}</span> : null}
    </Button>
  );
}

/** The board's danger-tinted action (Block supplier, Void receipt). */
export function BoardDangerAction({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <Button type="button" variant="danger" onClick={onClick} disabled={disabled}>
      {children}
    </Button>
  );
}

/**
 * Labelled form field frame for a control the family composes itself (a
 * textarea group, an amount pair). Plain inputs use the canonical
 * `TextField` / `SelectField` directly.
 */
export function BoardField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="v3-field">
      <span className="v3-label">{label}</span>
      {children}
    </label>
  );
}

/** Canonical field control class for inputs composed inside the family. */
export const BOARD_INPUT = "v3-input";

/** Two-column board form (555.8px columns, 16px gutter). */
export function BoardFormGrid({ children }: { children: ReactNode }) {
  return <div className="sp-form-grid">{children}</div>;
}
