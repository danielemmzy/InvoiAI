"use client";
// Forgot-password request — /forgot-password
//
// Approved Stitch frame `587e212b…` InvoiAI Standard Login — Forgot Password
// Request: editorial proof panel plus the reset request card. Request logic is
// unchanged (one POST, a success state, and a recoverable error state).

import Link from "next/link";
import { useState } from "react";
import { authApi } from "@/api/auth";
import { getErrorMessage } from "@/api/client";
import { AuthNotice } from "@/components/auth/AuthStitchLayout";

const FLOW_STEPS = [
  { icon: "receipt_long", label: "Capture", detail: "OCR & Line Parse" },
  { icon: "rule", label: "Reconcile", detail: "3-Way Match" },
  { icon: "account_balance", label: "ERP Ledger", detail: "Sync Complete" },
];

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await authApi.forgotPassword(email);
      setSent(true);
    } catch (err) {
      setError(getErrorMessage(err, "We couldn't send the reset email."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sfa-recovery-page">
      <main className="sfa-recovery-shell">
        <section className="sfa-recovery-brand" aria-label="InvoiAI controls">
          <div className="sfa-recovery-id">
            <div className="sfa-recovery-id" style={{ gap: 12 }}>
              <div className="sfa-recovery-monogram">IA</div>
              <div>
                <div className="sfa-recovery-name">InvoiAI</div>
                <div className="sfa-recovery-sub">Enterprise AP Ledger</div>
              </div>
            </div>
          </div>

          <div className="sfa-recovery-story">
            <p className="sfa-recovery-kicker">Immutable Audit Trail</p>
            <h1 className="sfa-recovery-headline">Every decision has a source. Every source has an owner.</h1>
            <p className="sfa-recovery-lede">
              Continuous cross-verification of vendor entities, multi-tier approvals, and GL coding synchronized automatically into your ERP.
            </p>

            <div className="sfa-recovery-flow">
              <div className="sfa-recovery-flow-head">
                <span>Pipeline Proof Flow</span>
                <span>
                  <span aria-hidden="true" className="material-symbols-outlined" style={{ fontSize: 12 }}>verified_user</span>
                  256-Bit Signed
                </span>
              </div>
              <div className="sfa-recovery-steps">
                {FLOW_STEPS.map((step) => (
                  <div key={step.label} className="sfa-recovery-step">
                    <span aria-hidden="true" className="material-symbols-outlined" style={{ fontSize: 20, color: "#b8c3ff" }}>{step.icon}</span>
                    <strong>{step.label}</strong>
                    <span>{step.detail}</span>
                  </div>
                ))}
              </div>
              <div className="sfa-recovery-meter" aria-hidden="true"><i /></div>
            </div>
          </div>

          <div className="sfa-recovery-foot">
            <span>Global Financial Controls</span>
            <strong>v4.18.2-cloud</strong>
          </div>
        </section>

        <section className="sfa-recovery-form-panel">
          <div className="sfa-recovery-inner">
            <h2 className="sfa-recovery-title">Reset your password</h2>
            <p className="sfa-recovery-desc">
              Enter your business email address and we&apos;ll send you a secure link to reset your credentials.
            </p>

            {sent ? (
              <div className="sfa-recovery-form">
                <div className="sfa-recovery-confirm" role="status">
                  <span aria-hidden="true" className="material-symbols-outlined" style={{ fontSize: 20 }}>check_circle</span>
                  <div>
                    <strong>Reset transmission dispatched</strong>
                    <p>If this email exists in our records, an encrypted token valid for 15 minutes has been delivered.</p>
                  </div>
                </div>
                <button
                  type="button"
                  className="sfa-recovery-submit"
                  onClick={() => {
                    setSent(false);
                    setEmail("");
                  }}
                >
                  Send another link
                </button>
                <Link href="/login" className="sfa-recovery-back">
                  <span aria-hidden="true" className="material-symbols-outlined" style={{ fontSize: 18 }}>arrow_back</span>
                  Back to sign in
                </Link>
              </div>
            ) : (
              <form onSubmit={submit} className="sfa-recovery-form" noValidate>
                <div>
                  <label htmlFor="forgot-email" className="sfa-recovery-label">Work email address</label>
                  <div className="sfa-recovery-field">
                    <span aria-hidden="true" className="material-symbols-outlined">mail</span>
                    <input
                      id="forgot-email"
                      type="email"
                      autoComplete="email"
                      placeholder="name@company.com"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      required
                      aria-invalid={error ? true : undefined}
                      aria-describedby="forgot-email-hint"
                    />
                  </div>
                  <p id="forgot-email-hint" className="sfa-recovery-hint">
                    Must match the verified address registered with your finance team.
                  </p>
                </div>

                {error && <AuthNotice tone="error">{error}</AuthNotice>}

                <button type="submit" className="sfa-recovery-submit" disabled={busy} aria-busy={busy}>
                  <span>{busy ? "Sending secure link…" : "Send reset link"}</span>
                  {!busy && <span aria-hidden="true" className="material-symbols-outlined" style={{ fontSize: 16 }}>arrow_forward</span>}
                </button>

                <Link href="/login" className="sfa-recovery-back">
                  <span aria-hidden="true" className="material-symbols-outlined" style={{ fontSize: 18 }}>arrow_back</span>
                  Back to sign in
                </Link>

                <div className="sfa-recovery-tip">
                  <span aria-hidden="true" className="material-symbols-outlined">info</span>
                  <div>
                    <strong>SSO or Google Workspace user?</strong>
                    <p>If your organization enforces SAML Single Sign-On, please use your company SSO portal.</p>
                  </div>
                </div>
              </form>
            )}
          </div>

          <div className="sfa-recovery-badges">
            <span>
              <span aria-hidden="true" className="material-symbols-outlined">lock</span>
              Encrypted Request
            </span>
            <span>
              <span aria-hidden="true" className="material-symbols-outlined">history</span>
              Audit-Logged Session
            </span>
          </div>

          <div className="sfa-recovery-legal">
            <span>
              Need help? <a href="mailto:security@invoiai.io">Contact security@invoiai.io</a>
            </span>
            <span>ISO 27001 Certified · TLS 1.3 Strict</span>
          </div>
        </section>
      </main>
    </div>
  );
}
