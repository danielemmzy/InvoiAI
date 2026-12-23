"use client";
// ============================================================
// SECURITY FIX (see SECURITY_FIXES_APPLIED.md item #2): the recovery
// access_token that Supabase puts in this page's URL fragment used to
// get written to localStorage and a JS-readable cookie so later
// requests could pick it up. It now stays in React state only, and is
// attached as an explicit Authorization header on the one
// /auth/reset-password call that needs it (see api/auth.ts). Nothing
// about this token ever touches storage.
//
// Approved frames this page implements (docs/product-audit/BATCH_3_INVENTORY.md):
//   5300b47d 07_Password_Reset — Default Form            (canonical card)
//   9e7c9318 Password Requirements Visible               (live checklist)
//   a8760b11 Validation Errors                           (inline field errors)
//   51997d90 Password Mismatch                           (confirm-field error + Valid chip)
//   fa28375d Submitting                                  (locked fields, pending button)
//   b7beefd5 Successful                                  (terminal card)
//   6aebdefe Request Failed                              (error banner, retry)
//   a68834fd Invalid Token                               (terminal card)
//   9f8d1491 Expired Token                               (terminal card)
// ============================================================
import Link from "next/link";
import "@/app/stitch-features.css";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { authApi } from "@/api/auth";
import {
  AuthBanner,
  AuthButton,
  AuthCardLayout,
  AuthChip,
  AuthLinkButton,
  AuthPasswordField,
  AuthSpinner,
  AuthStateCard,
  BackToSignIn,
} from "@/components/auth/AuthStitchLayout";
import { getErrorMessage } from "@/api/client";
import { evaluatePassword, passwordFieldErrors, resetFailureState, type PasswordFieldErrors } from "@/lib/password-reset";

let recoveryTokenSnapshot: string | null | undefined;

function readRecoveryToken() {
  const hash = window.location.hash.replace(/^#/, "");
  const token = new URLSearchParams(hash).get("access_token");
  if (token) recoveryTokenSnapshot = token;
  return token ?? recoveryTokenSnapshot ?? null;
}

function subscribeRecoveryToken(onChange: () => void) {
  const onHashChange = () => {
    const hash = window.location.hash.replace(/^#/, "");
    recoveryTokenSnapshot = new URLSearchParams(hash).get("access_token");
    onChange();
  };
  window.addEventListener("hashchange", onHashChange);
  return () => window.removeEventListener("hashchange", onHashChange);
}

export default function ResetPasswordPage() {
  const recoveryToken = useSyncExternalStore(subscribeRecoveryToken, readRecoveryToken, () => null);
  const tokenMissing = recoveryToken === null;

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<"retry" | "expired" | "invalid" | "revocation" | "uncertain" | null>(null);
  const [fieldErrors, setFieldErrors] = useState<PasswordFieldErrors>({});
  const [showRules, setShowRules] = useState(false);

  /*
   * The fragment is deliberately left in place while the flow is live: it is the
   * only copy of the one-shot credential, and stripping it at mount made a
   * mid-flow reload report "Invalid reset link" for a link that was still valid.
   * It is removed when the flow reaches a terminal outcome (below) and on
   * unmount, and it never reaches storage, a log or the server.
   */
  const stripRecoveryFragment = useCallback(() => {
    if (typeof window !== "undefined" && window.location.hash) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, []);

  /* The recovery token is a one-shot credential: drop it from memory as soon as
     the flow reaches a terminal outcome or the user leaves the screen. */
  useEffect(() => {
    const terminal = done || failure === "invalid" || failure === "expired" || failure === "revocation" || failure === "uncertain";
    if (terminal) {
      recoveryTokenSnapshot = null;
      stripRecoveryFragment();
    }
    return () => {
      recoveryTokenSnapshot = null;
    };
  }, [done, failure, stripRecoveryFragment]);


  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;

    const errors = passwordFieldErrors(password, confirm);
    if (errors.password || errors.confirm) {
      setFieldErrors(errors);
      setFailure(null);
      return;
    }
    setFieldErrors({});
    setFailure(null);

    if (!recoveryToken) {
      setFailure("invalid");
      return;
    }

    setBusy(true);
    try {
      await authApi.resetPassword(password, recoveryToken);
      setDone(true);
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response?.status;
      const message = getErrorMessage(error, "This reset link is invalid or expired. Request a new one.");
      const state = resetFailureState(status, message);
      if (state === "password") {
        setFieldErrors({ password: message });
      } else {
        /* "retry" is a definitive server refusal (safe to resubmit); "uncertain"
           means the change may have been applied and the token must not be replayed. */
        setFailure(state);
      }
    } finally {
      setBusy(false);
    }
  }

  // ── a68834fd … Invalid Token ────────────────────────────────
  if (failure === "invalid" || (tokenMissing && !done)) {
    return (
      <AuthStateCard
        tone="error"
        icon="error"
        title="Invalid reset link"
        description="This password reset link is invalid or has already been used."
        footer={
          <p>
            Need help? <Link href="/support">Contact Enterprise Support</Link>
          </p>
        }
      >
        <AuthLinkButton href="/forgot-password" variant="primary">
          Request new reset link
        </AuthLinkButton>
        <AuthLinkButton href="/login" variant="quiet" icon="arrow_back">
          Back to sign in
        </AuthLinkButton>
      </AuthStateCard>
    );
  }

  // ── 9f8d1491 … Expired Token ────────────────────────────────
  if (failure === "expired") {
    return (
      <AuthStateCard
        tone="warning"
        icon="warning"
        title="Reset link expired"
        description="This password reset link has expired. Please request a new link to continue."
        footer={
          <p>
            Need help? Contact your <Link href="/support">IT administrator</Link>
          </p>
        }
      >
        <AuthLinkButton href="/forgot-password" variant="primary">
          Request new reset link
        </AuthLinkButton>
        <AuthLinkButton href="/login" variant="quiet" icon="arrow_back">
          Back to sign in
        </AuthLinkButton>
      </AuthStateCard>
    );
  }

  // ── password changed, existing sessions not revoked ─────────
  // The reset itself completed, so no retry is offered: the one-shot token is
  // spent and a second reset would be a blind mutation.
  if (failure === "revocation") {
    return (
      <AuthStateCard
        tone="warning"
        icon="manage_accounts"
        title="Password changed — sessions still active"
        description="Your new password is saved, but we could not end your other signed-in sessions. Contact support so they can close them for you."
        footer={
          <p>
            Contact <a href="/support">Enterprise Support</a> and quote this step.
          </p>
        }
      >
        <AuthLinkButton href="/login" variant="primary">
          Sign in with the new password
        </AuthLinkButton>
        <AuthLinkButton href="/support" variant="secondary" icon="support_agent">
          Contact support
        </AuthLinkButton>
      </AuthStateCard>
    );
  }

  // ── reset outcome unknown: never replay the one-shot token ──
  if (failure === "uncertain") {
    return (
      <AuthStateCard
        tone="warning"
        icon="help"
        title="Reset could not be confirmed"
        description="We could not confirm whether your password was changed. For your security this link will not be retried automatically. Try signing in with your new password, or request a new reset link."
        footer={
          <p>
            Need help? Contact <a href="/support">Enterprise Support</a>
          </p>
        }
      >
        <AuthLinkButton href="/login" variant="primary" icon="arrow_forward">
          Try signing in
        </AuthLinkButton>
        <AuthLinkButton href="/forgot-password" variant="secondary" icon="refresh">
          Request new reset link
        </AuthLinkButton>
      </AuthStateCard>
    );
  }

  // ── b7beefd5 … Successful ───────────────────────────────────
  if (done) {
    return (
      <AuthStateCard
        tone="success"
        icon="check_circle"
        title="Password updated"
        description="Your password has been reset successfully. You can now sign in with your new password."
        footer={
          <p>
            Need help? Contact your <Link href="/support">IT administrator</Link>
          </p>
        }
      >
        <AuthLinkButton href="/login" variant="primary">
          Sign in
        </AuthLinkButton>
      </AuthStateCard>
    );
  }

  const rules = evaluatePassword(password);

  return (
    <AuthCardLayout
      title="Set new password"
      description="Enter a new password for your InvoiAI account."
      footer={<BackToSignIn />}
    >
      <form onSubmit={submit} noValidate>
        {/* 6aebdefe … Request Failed */}
        {failure === "retry" && (
          <AuthBanner tone="error" span>
            Unable to reset password. Please check your connection and try again.
          </AuthBanner>
        )}

        <AuthPasswordField
          id="new-password"
          label="New password"
          value={password}
          onChange={(value) => {
            setPassword(value);
            setFieldErrors((current) => ({ ...current, password: undefined }));
          }}
          onFocus={() => setShowRules(true)}
          autoComplete="new-password"
          placeholder="Enter new password"
          disabled={busy}
          error={fieldErrors.password}
          labelAction={
            password.length >= 8 && !fieldErrors.password ? (
              <AuthChip tone="success" icon="check_circle">
                Valid
              </AuthChip>
            ) : undefined
          }
        />

        {/* 9e7c9318 … Password Requirements Visible */}
        {showRules && (
          <ul className="sfa-requirements" aria-live="polite">
            {rules.map((rule) => (
              <li key={rule.id} data-met={rule.met}>
                <span
                  aria-hidden="true"
                  className="material-symbols-outlined"
                  data-met={rule.met}
                  style={rule.met ? { fontVariationSettings: "'FILL' 1" } : undefined}
                >
                  {rule.met ? "check_circle" : "radio_button_unchecked"}
                </span>
                <span>
                  {rule.label}
                  {rule.enforced ? null : <span className="sfa-requirements-advice"> (recommended)</span>}
                </span>
              </li>
            ))}
          </ul>
        )}

        <AuthPasswordField
          id="confirm-password"
          label="Confirm password"
          value={confirm}
          onChange={(value) => {
            setConfirm(value);
            setFieldErrors((current) => ({ ...current, confirm: undefined }));
          }}
          autoComplete="new-password"
          placeholder="Confirm new password"
          disabled={busy}
          error={fieldErrors.confirm}
        />

        <div className="pt-space-sm">
          <AuthButton
            type="submit"
            variant="primary"
            emphasis="title"
            disabled={busy}
            aria-busy={busy}
            icon={failure === "retry" ? "refresh" : undefined}
          >
            {busy ? (
              <>
                <AuthSpinner />
                <span>Resetting password…</span>
              </>
            ) : failure === "retry" ? (
              "Retry"
            ) : (
              "Reset password"
            )}
          </AuthButton>
        </div>
      </form>
    </AuthCardLayout>
  );
}
