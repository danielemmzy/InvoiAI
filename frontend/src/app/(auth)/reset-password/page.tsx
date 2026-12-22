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
import { useEffect, useState, useSyncExternalStore } from "react";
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

  useEffect(() => {
    if (recoveryToken) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, [recoveryToken]);

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<"retry" | "expired" | "invalid" | null>(null);
  const [fieldErrors, setFieldErrors] = useState<PasswordFieldErrors>({});
  const [showRules, setShowRules] = useState(false);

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
      } else if (state === "expired" || state === "invalid") {
        setFailure(state);
      } else {
        setFailure("retry");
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
                <span>{rule.label}</span>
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
          placeholder="Re-enter new password"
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
