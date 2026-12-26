"use client";

import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Canonical search control (board AP-01): 40px field, 16px leading icon,
 * `--v3-bg-field`. It is a real form so Enter submits through the caller's
 * router — the shell never fakes a client-side index.
 */
export function SearchField({
  value,
  onChange,
  onSubmit,
  placeholder,
  label,
  name = "q",
}: {
  value: string;
  onChange: (next: string) => void;
  onSubmit?: () => void;
  placeholder: string;
  label: string;
  name?: string;
}) {
  return (
    <form
      className="v3-search"
      role="search"
      style={{ width: "100%" }}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.();
      }}
    >
      <span aria-hidden="true" className="sk-i sk-i-16">
        search
      </span>
      <input
        type="search"
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
      />
    </form>
  );
}

export type TabItem = { label: string; href?: string; count?: number; active?: boolean; onClick?: () => void };

/**
 * Canonical tab strip (board AP-01): equal-width 40px tabs, the selected one
 * on `--v3-bg-selected` with a cobalt label.
 */
export function Tabs({ items, label }: { items: TabItem[]; label: string }) {
  return (
    <div className="v3-tabs" role="tablist" aria-label={label}>
      {items.map((item) => {
        const className = `v3-tab${item.active ? " v3-tab--active" : ""}`;
        const content = (
          <>
            {item.label}
            {typeof item.count === "number" ? (
              <span className="v3-badge v3-badge--neutral" style={{ marginLeft: 8 }}>
                {item.count}
              </span>
            ) : null}
          </>
        );
        if (item.href) {
          return (
            <Link key={item.label} href={item.href} className={className} role="tab" aria-selected={item.active ? true : false}>
              {content}
            </Link>
          );
        }
        return (
          <button
            key={item.label}
            type="button"
            className={className}
            role="tab"
            aria-selected={item.active ? true : false}
            onClick={item.onClick}
          >
            {content}
          </button>
        );
      })}
    </div>
  );
}

/** Canonical pagination bar (board AP-01: `< Previous  Page 1 of N  Next >`). */
export function Pagination({
  page,
  pageCount,
  onPrevious,
  onNext,
  busy,
}: {
  page: number;
  pageCount: number;
  onPrevious: () => void;
  onNext: () => void;
  busy?: boolean;
}) {
  return (
    <nav className="v3-pagination" aria-label="Pagination">
      <button type="button" onClick={onPrevious} disabled={busy || page <= 1}>
        ‹ Previous
      </button>
      <span>
        Page {page} of {Math.max(pageCount, 1)}
      </span>
      <button type="button" onClick={onNext} disabled={busy || page >= pageCount}>
        Next ›
      </button>
    </nav>
  );
}

/** Canonical icon button (header shortcuts, toolbar actions). */
export function IconButton({
  icon,
  label,
  onClick,
  quiet,
}: {
  icon: string;
  label: string;
  onClick?: () => void;
  quiet?: boolean;
}) {
  return (
    <button
      type="button"
      className={`v3-icon-btn${quiet ? " v3-icon-btn--quiet" : ""}`}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <span aria-hidden="true" className="sk-i sk-i-18">
        {icon}
      </span>
    </button>
  );
}

/** Canonical section header — a heading plus optional trailing actions. */
export function SectionHeader({ title, actions, id }: { title: string; actions?: ReactNode; id?: string }) {
  return (
    <div className="v3-section-head">
      <h2 className="v3-section-title" id={id}>
        {title}
      </h2>
      {actions ? <div className="v3-page-actions">{actions}</div> : null}
    </div>
  );
}
