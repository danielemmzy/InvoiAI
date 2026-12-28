"use client";

/**
 * Approved V3 authentication layout — AUTH-01 … AUTH-10.
 *
 * The Premium Screen Review draws every account screen as one white card on a
 * pale page: a dark brand panel on the left (identical content on all ten
 * boards) and the form column on the right, 620 px wide, starting 94 px into
 * the white area. On the mobile boards the brand panel collapses to an 80 px
 * header bar carrying the wordmark and the Help link, and the form card sits
 * directly below it, form-first and above the fold.
 *
 * This file owns the authentication *composition* only. Every control, field,
 * button and state comes from FreePi 1's canonical component contract
 * (`@/components/v3` + `src/styles/v3-tokens.css`). Auth screens never render
 * inside the authenticated dashboard shell, so they import the token and
 * component stylesheets directly instead of inheriting them from StitchShell.
 *
 * Geometry lives in `auth-board.css`.
 */

import type { ReactNode } from "react";
import { useState } from "react";
import { TextField } from "@/components/v3";
import "@/styles/v3-tokens.css";
import "@/styles/v3-components.css";
// Canonical V3 icon registry (Material Symbols Outlined via `.sk-i`). The
// canonical v3 components use the same registry, but auth routes render
// outside StitchShell, which is where the shell stylesheet is normally loaded.
import "@/app/stitch.css";
import "./auth-board.css";

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} aria-hidden="true">
      <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DocIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path d="M7 3h7l4 4v14H7z" strokeLinejoin="round" />
      <path d="M10 12h6M10 16h4" strokeLinecap="round" />
    </svg>
  );
}

/** Brand panel shared by all ten approved authentication boards. */
function BrandPanel() {
  return (
    <aside className="au-brand">
      <div className="au-brand-logo">
        <span className="au-logo-mark" aria-hidden="true">
          I
        </span>
        <span className="au-logo-word">InvoiAI</span>
      </div>
      <a className="au-brand-help" href="/support">
        Help
      </a>

      <p className="au-brand-eyebrow">Finance, connected</p>
      <h2 className="au-brand-headline">
        <span>Your finances.</span>
        <span>Under control.</span>
      </h2>
      <p className="au-brand-sub">One workspace. One clear workflow.</p>

      <div className="au-mock" aria-hidden="true">
        <div className="au-mock-back" />
        <div className="au-mock-card">
          <div className="au-mock-head">
            <span className="au-mock-icon">
              <DocIcon />
            </span>
            <span className="au-mock-title">Invoice</span>
          </div>
          <p className="au-mock-note">Evidence reviewed</p>
          <div className="au-mock-bars">
            <i />
            <i />
            <i />
          </div>
        </div>
        <div className="au-mock-badge">
          <CheckIcon />
        </div>
      </div>

      <div className="au-brand-deco" aria-hidden="true" />
      <p className="au-brand-foot">Evidence before decisions</p>
    </aside>
  );
}

export function AuthBoardLayout({
  offset,
  surface,
  children,
}: {
  /** Vertical position of the form column, as drawn on the boards:
   *  `tall` (AUTH-01 and ONB-01…07), `low` (AUTH-10), default for the rest. */
  offset?: "tall" | "low";
  /** The onboarding boards share this brand panel but set their own form
   *  column, so they carry their own `onb-*` classes beside the `au-*` ones. */
  surface?: "onb";
  children: ReactNode;
}) {
  return (
    <div className={surface ? `au-page onb-page` : "au-page"}>
      <main className="au-card">
        <BrandPanel />
        <section className="au-form">
          <div className="au-form-inner" data-offset={offset}>
            {children}
          </div>
        </section>
      </main>
    </div>
  );
}

export function AuthBoardHeading({
  title,
  lede,
}: {
  title: string;
  lede: string;
}) {
  return (
    <header>
      <h1 className="au-title">{title}</h1>
      <p className="au-lede">{lede}</p>
    </header>
  );
}

/**
 * Password field with the approved inline Show / Hide control.
 *
 * The label, the `aria-describedby` / `aria-invalid` wiring and the error and
 * hint rendering are the canonical `TextField`'s. The board also places an
 * action on the label row and a Show control inside the field; both are
 * positioned by `auth-board.css` rather than re-implemented here.
 */
export function AuthBoardPasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  placeholder,
  error,
  hint,
  labelAction,
  disabled,
  onFocus,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password";
  placeholder?: string;
  error?: string;
  /** A plain string is wired through the canonical hint; a node (the live
   *  password-rule checklist) is rendered beneath the field instead. */
  hint?: ReactNode;
  labelAction?: ReactNode;
  disabled?: boolean;
  onFocus?: () => void;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="au-password-field">
      {labelAction ? <span className="au-label-action">{labelAction}</span> : null}
      <TextField
        id={id}
        label={label}
        type={visible ? "text" : "password"}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onFocus={onFocus}
        autoComplete={autoComplete}
        placeholder={placeholder}
        disabled={disabled}
        error={error}
        hint={typeof hint === "string" ? hint : undefined}
      />
      {typeof hint !== "string" && hint ? hint : null}
      <button
        type="button"
        aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
        aria-pressed={visible}
        onClick={() => setVisible((current) => !current)}
        disabled={disabled}
        className="au-input-action"
      >
        {visible ? "Hide" : "Show"}
      </button>
    </div>
  );
}
