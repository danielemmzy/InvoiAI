"use client";

/**
 * Approved standalone authentication layouts.
 *
 * Transcribed from the approved Stitch frames — nothing here is a new design:
 *  - `AuthSplitLayout`  `52fe220c…` InvoiAI Standard Login (Split Brand View)
 *                       `e48f68a0…` InvoiAI Standard Sign Up (Split Brand View)
 *  - `AuthCardLayout`   `5300b47d…` / `527742fd…` compact centred card
 *
 * Auth screens are deliberately not rendered inside the authenticated dashboard
 * shell: the approved frames draw their own page chrome. All geometry lives in
 * `auth-stitch.css`, transcribed in pixels from those frames.
 */

import type { ReactNode } from "react";
import Link from "next/link";
import { useState } from "react";

function BoltIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
      <path d="M13 2L3 14h8l-2 8 10-12h-8l2-8z" />
    </svg>
  );
}

function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <span aria-hidden="true" className="material-symbols-outlined" style={{ fontSize: size }}>
      {name}
    </span>
  );
}

/** Source invoice → verified document, drawn in the approved brand panel. */
function WorkflowCard() {
  return (
    <div className="sfa-workflow-card" aria-hidden="true">
      <div className="sfa-doc">
        <i />
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="sfa-flow-arrow">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
          <path d="M14 5l7 7m0 0l-7 7m7-7H3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <div className="sfa-verified-badge">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3}>
          <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    </div>
  );
}

export function AuthSplitLayout({
  variant = "login",
  headline,
  subline,
  features,
  statusTitle,
  statusLine,
  statusAvatar,
  children,
}: {
  /** `login` (52fe220c) or `signup` (e48f68a0) — two approved variants. */
  variant?: "login" | "signup";
  headline: string;
  subline?: string;
  /** Capability list; the sign-up frame draws three checks. */
  features?: string[];
  statusTitle?: string;
  /** Sign-up frames one line; the login frame pairs a title with a sub-line. */
  statusLine?: string;
  /** Login frame draws a status glyph; the sign-up frame draws an avatar initial. */
  statusAvatar?: string;
  children: ReactNode;
}) {
  return (
    <div className="sfa-page" data-variant={variant}>
      <main className="sfa-split">
        <section className="sfa-brand-panel">
          {/* Logo + editorial block stay one group so the panel's
              space-between only separates it from the status line. */}
          <div className="sfa-brand-top">
            <div className="sfa-brand-mark">
              <BoltIcon />
              <span>
                invoi<span className="sfa-brand-ai">AI</span>
              </span>
            </div>

            <div className="sfa-brand-body">
              <h2 className="sfa-headline">{headline}</h2>
              {subline ? <p className="sfa-subline">{subline}</p> : null}
              {features && features.length > 0 ? (
                <ul className="sfa-feature-list">
                  {features.map((feature) => (
                    <li key={feature}>{feature}</li>
                  ))}
                </ul>
              ) : null}
              <WorkflowCard />
            </div>
          </div>

          <div className="sfa-status">
            <div className="sfa-status-avatar">
              {statusAvatar ?? (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </div>
            {statusLine ? (
              <div>
                <strong>{statusTitle}</strong>
                <span>{statusLine}</span>
              </div>
            ) : (
              <p>{statusTitle}</p>
            )}
          </div>

          <div className="sfa-orb" aria-hidden="true" />
        </section>

        <section className="sfa-form-card">
          <div className="sfa-form-inner">{children}</div>
        </section>
      </main>
    </div>
  );
}

export function AuthCardLayout({
  title,
  description,
  icon,
  brand = "full",
  width = "sm",
  children,
  footer,
  legal,
}: {
  title: string;
  description: ReactNode;
  /** `527742fd` draws the title block centred under a badge; `5300b47d` does not. */
  icon?: string;
  /** `5300b47d` pairs the wordmark with "Enterprise AP"; `527742fd` does not. */
  brand?: "full" | "compact";
  /** `527742fd` uses a 448px column; `5300b47d` a 440px one. */
  width?: "sm" | "md";
  children: ReactNode;
  footer?: ReactNode;
  legal?: ReactNode;
}) {
  return (
    <div className="sfa-card-page">
      <main className="sfa-card-shell" data-width={width} data-brand={brand}>
        <div className="sfa-card-brand">
          <div className="sfa-card-brand-icon">
            <Icon name="receipt_long" size={22} />
          </div>
          <div>
            <div className="sfa-card-brand-name">InvoiAI</div>
            {brand === "full" ? <div className="sfa-card-brand-sub">Enterprise AP</div> : null}
          </div>
        </div>

        <section className="sfa-card">
          {icon ? (
            <div className="sfa-card-head">
              <div className="sfa-card-badge">
                <Icon name={icon} size={24} />
              </div>
              <h1 className="sfa-card-title">{title}</h1>
              <p className="sfa-card-lede">{description}</p>
            </div>
          ) : (
            <>
              <h1 className="sfa-card-title">{title}</h1>
              <p className="sfa-card-lede">{description}</p>
            </>
          )}
          {children}
        </section>

        {footer && <footer className="sfa-card-foot">{footer}</footer>}
        {legal && <div className="sfa-card-legal">{legal}</div>}
      </main>
    </div>
  );
}

/**
 * Terminal result card used by the approved outcome frames
 * (`b7beefd5` password updated, `a68834fd` invalid link, `9f8d1491` expired
 * link, `083a96a1` email verified, `37d274a4` verification failed).
 */
export function AuthStateCard({
  tone,
  icon,
  title,
  description,
  chip,
  children,
  footer,
}: {
  tone: "success" | "error" | "warning";
  icon: string;
  title: string;
  description: ReactNode;
  /** `7605978e` draws an "Email Verified" chip between the badge and the title. */
  chip?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="sfa-card-page">
      <main className="sfa-card-shell">
        <div className="sfa-card-brand">
          <div className="sfa-card-brand-icon">
            <Icon name="receipt_long" size={22} />
          </div>
          <div>
            <div className="sfa-card-brand-name">InvoiAI</div>
            <div className="sfa-card-brand-sub">Enterprise AP</div>
          </div>
        </div>

        <section className="sfa-card">
          <div className="sfa-state-card">
            <div className="sfa-state-icon" data-tone={tone}>
              <Icon name={icon} size={32} />
            </div>
            {chip ? <div className="sfa-state-chip">{chip}</div> : null}
            <h1 className="sfa-card-title">{title}</h1>
            <p className="sfa-card-lede">{description}</p>
            {children && <div className="sfa-state-actions">{children}</div>}
          </div>
        </section>

        {footer && <footer className="sfa-card-foot">{footer}</footer>}
      </main>
    </div>
  );
}

/** Form-level message banner (`6aebdefe`, `37d274a4`, `294fbf8f`, `6b30629e`). */
export function AuthBanner({
  tone,
  icon,
  span = false,
  children,
}: {
  tone: "error" | "warning" | "success" | "info";
  icon?: string;
  /** `6aebdefe` draws the failure banner across the full card width. */
  span?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className="sfa-banner"
      data-tone={tone}
      data-span={span ? "full" : undefined}
      role={tone === "error" || tone === "warning" ? "alert" : "status"}
    >
      <Icon name={icon ?? (tone === "error" ? "error" : tone === "warning" ? "warning" : tone === "success" ? "check_circle" : "info")} size={20} />
      <span>{children}</span>
    </div>
  );
}

/** Inline field error, tied to the field through `aria-describedby`. */
export function AuthFieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p className="sfa-field-error" id={id}>
      <Icon name="error" size={16} />
      <span>{children}</span>
    </p>
  );
}

/** Small status chip (`51997d90` Valid, `07dc82ce` Expired, `a28548d3` Checking). */
export function AuthChip({
  tone,
  icon,
  children,
}: {
  tone: "success" | "warning" | "info";
  icon?: string;
  children: ReactNode;
}) {
  return (
    <span className="sfa-chip" data-tone={tone}>
      {icon ? <Icon name={icon} size={14} /> : null}
      <span>{children}</span>
    </span>
  );
}

/** Spinner shown inside a pending control (`fa28375d`, `a28548d3`). */
export function AuthSpinner() {
  return <span aria-hidden="true" className="sfa-spinner" />;
}

/** Primary / secondary / quiet action button in the approved card geometry. */
export function AuthButton({
  variant = "primary",
  emphasis = "label",
  icon,
  children,
  ...rest
}: {
  variant?: "primary" | "secondary" | "quiet";
  /** `5300b47d` labels the submit with title-sm; `527742fd` uses label-md. */
  emphasis?: "label" | "title";
  icon?: string;
  children: ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className="sfa-btn" data-variant={variant} data-emphasis={emphasis} {...rest}>
      {icon ? <Icon name={icon} size={18} /> : null}
      {children}
    </button>
  );
}

/** Link styled as an approved card action. */
export function AuthLinkButton({
  variant = "secondary",
  icon,
  href,
  children,
}: {
  variant?: "primary" | "secondary" | "quiet";
  icon?: string;
  href: string;
  children: ReactNode;
}) {
  return (
    <Link href={href} className="sfa-btn" data-variant={variant}>
      {icon ? <Icon name={icon} size={18} /> : null}
      <span>{children}</span>
    </Link>
  );
}

/** Back-to-sign-in link that ends every compact auth card. */
export function BackToSignIn({ tone = "accent" }: { tone?: "accent" | "muted" }) {
  return (
    <Link href="/login" className="sfa-back-link" data-tone={tone === "muted" ? "muted" : undefined}>
      <Icon name="arrow_back" size={18} />
      <span>Back to sign in</span>
    </Link>
  );
}

/**
 * Password field with the approved visibility toggle. The toggle is a real
 * button with an accessible name and pressed state, so it is keyboard operable
 * and never announces the password value.
 */
export function AuthPasswordField({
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
  hint?: ReactNode;
  labelAction?: ReactNode;
  disabled?: boolean;
  onFocus?: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className="sfa-field">
      <div className="sfa-field-head">
        <label htmlFor={id} className="sfa-label">
          {label}
        </label>
        {labelAction}
      </div>
      <div className="sfa-password">
        <input
          id={id}
          type={visible ? "text" : "password"}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onFocus={onFocus}
          autoComplete={autoComplete}
          placeholder={placeholder}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className="sfa-input"
        />
        <button
          type="button"
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          aria-pressed={visible}
          onClick={() => setVisible((current) => !current)}
          disabled={disabled}
          className="sfa-password-toggle"
        >
          <Icon name={visible ? "visibility_off" : "visibility"} size={20} />
        </button>
      </div>
      {error ? (
        <AuthFieldError id={`${id}-error`}>{error}</AuthFieldError>
      ) : hint ? (
        <p id={`${id}-hint`} className="sfa-field-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** Inline form-level error/success banner used by the compact auth cards. */
export function AuthNotice({ tone, children }: { tone: "error" | "success" | "info"; children: ReactNode }) {
  return (
    <div role={tone === "error" ? "alert" : "status"} data-tone={tone} className="sfa-notice">
      <Icon name={tone === "error" ? "error" : tone === "success" ? "check_circle" : "info"} size={16} />
      <span>{children}</span>
    </div>
  );
}
