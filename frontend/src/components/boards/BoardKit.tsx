"use client";

/**
 * InvoiAI V3 — Batch 2 board kit (additive contract).
 *
 * Shared composition primitives for the Batch 2 customer boards, measured from
 * the Premium V3 Screen Review panels:
 *
 *   heading    30/38 title + 16/24 subtitle + right-aligned action
 *   filters    labelled 44px control row (`FilterSelect` / `FilterSearch`)
 *   records    table card + pager strip + mobile record cards
 *   forms      labelled fields, 2-column grid, one footer action bar
 *   footer     right-aligned links and buttons in a subtle bar
 *
 * Nothing here owns data. Every value is passed in by the board, so a board can
 * state the contract's own answer — including "unavailable" — without this kit
 * inventing one. Tokens live in `src/styles/v3-tokens.css`; geometry in
 * `src/styles/v3-boards.css`.
 */

import Link from "next/link";
import type { ReactNode } from "react";
import { V3Icon, type V3IconName } from "@/components/v3";

export function BoardPage({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <div className="v3-page v3-board" id={id}>
      {children}
    </div>
  );
}

/** A white measured panel (form card, records card, centered action card). */
export function BoardPanel({
  children,
  className = "",
  label,
}: {
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <section className={`v3-board-panel ${className}`.trim()} aria-label={label}>
      {children}
    </section>
  );
}

/** Labelled 44px select control — the approved filter/field geometry. */
export function FilterSelect({
  label,
  id,
  icon,
  value,
  onChange,
  options,
  disabled,
}: {
  label: string;
  id: string;
  icon: V3IconName;
  value: string;
  onChange: (next: string) => void;
  options: Array<{ value: string; label: string }>;
  disabled?: boolean;
}) {
  return (
    <div className="v3-filter">
      <label htmlFor={id} className="v3-filter-label">
        {label}
      </label>
      <div className="v3-control">
        <span className="v3-control-tile" aria-hidden="true">
          <V3Icon name={icon} size="sm" />
        </span>
        <select
          id={id}
          className="v3-control-select"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <span className="v3-control-caret" aria-hidden="true">
          <V3Icon name="chevron-down" size="sm" />
        </span>
      </div>
    </div>
  );
}

/** Labelled 44px search control — the approved filter geometry. */
export function FilterSearch({
  label,
  id,
  icon = "search",
  value,
  onChange,
  placeholder,
}: {
  label: string;
  id: string;
  icon?: V3IconName;
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
}) {
  return (
    <div className="v3-filter">
      <label htmlFor={id} className="v3-filter-label">
        {label}
      </label>
      <div className="v3-control">
        <span className="v3-control-tile" aria-hidden="true">
          <V3Icon name={icon} size="sm" />
        </span>
        <input
          id={id}
          type="search"
          className="v3-control-input"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
        />
      </div>
    </div>
  );
}

/** Labelled read-out field — the approved board shows a value in a field frame. */
export function ReadoutField({
  label,
  value,
  note,
  tone,
  id,
}: {
  label: string;
  value: string;
  note?: string;
  tone?: "neutral" | "positive" | "caution";
  id?: string;
}) {
  return (
    <div className="v3-board-field">
      <span className="v3-filter-label">{label}</span>
      <div className="v3-board-readout" id={id} data-tone={tone ?? "neutral"}>
        <span className="v3-board-readout-value">{value}</span>
      </div>
      {note ? <span className="v3-board-field-note">{note}</span> : null}
    </div>
  );
}

/** A labelled editable input in the approved form-field geometry. */
export function BoardInput({
  label,
  id,
  value,
  onChange,
  placeholder,
  type = "text",
  hint,
  disabled,
  name,
}: {
  label: string;
  id: string;
  value: string;
  onChange?: (next: string) => void;
  placeholder?: string;
  type?: string;
  hint?: string;
  disabled?: boolean;
  name?: string;
}) {
  return (
    <div className="v3-board-field">
      <label htmlFor={id} className="v3-filter-label">
        {label}
      </label>
      <input
        id={id}
        name={name}
        type={type}
        className="v3-board-input"
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange?.(event.target.value)}
        disabled={disabled}
      />
      {hint ? <span className="v3-board-field-note">{hint}</span> : null}
    </div>
  );
}

/** A labelled select in the approved form-field geometry. */
export function BoardSelect({
  label,
  id,
  value,
  onChange,
  options,
  disabled,
}: {
  label: string;
  id: string;
  value: string;
  onChange?: (next: string) => void;
  options: Array<{ value: string; label: string }>;
  disabled?: boolean;
}) {
  return (
    <div className="v3-board-field">
      <label htmlFor={id} className="v3-filter-label">
        {label}
      </label>
      <select
        id={id}
        className="v3-board-input v3-board-select"
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
        disabled={disabled}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Records card: pager threshold + optional mobile record cards.
 * Rows are rendered by the caller — the kit only supplies the frame.
 */
export function RecordsPanel({ children }: { children: ReactNode }) {
  return <div className="v3-table-card v3-records-panel">{children}</div>;
}

export function RecordsPager({
  page,
  pageCount,
  onPrevious,
  onNext,
}: {
  page: number;
  pageCount: number;
  onPrevious: () => void;
  onNext: () => void;
}) {
  return (
    <div className="v3-records-pager">
      <button type="button" onClick={onPrevious} disabled={page <= 1} aria-label="Previous page">
        ‹ Previous
      </button>
      <span>
        Page {page} of {Math.max(pageCount, 1)}
      </span>
      <button type="button" onClick={onNext} disabled={page >= pageCount} aria-label="Next page">
        Next ›
      </button>
    </div>
  );
}

/** Approved footer action bar: links first, then secondary/primary buttons. */
export function BoardFooter({ children }: { children: ReactNode }) {
  return <div className="v3-page-footerbar v3-board-footer">{children}</div>;
}

export function FooterLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="v3-footer-link">
      {children}
    </Link>
  );
}

export function FooterButton({
  children,
  onClick,
  variant = "secondary",
  disabled,
  type = "button",
  form,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary";
  disabled?: boolean;
  type?: "button" | "submit";
  form?: string;
}) {
  return (
    <button
      type={type}
      form={form}
      onClick={onClick}
      disabled={disabled}
      className={`v3-btn v3-btn--${variant} v3-board-footer-btn`}
    >
      {children}
    </button>
  );
}

/** Two-column approved form grid. */
export function FormGrid({ children }: { children: ReactNode }) {
  return <div className="v3-board-form-grid">{children}</div>;
}

/** Honest dependency state for a board whose contract is not mounted. */
export function DependencyNotice({ title, body }: { title: string; body: string }) {
  return (
    <div className="v3-board-dependency" role="status">
      <strong>{title}</strong>
      <span>{body}</span>
    </div>
  );
}
