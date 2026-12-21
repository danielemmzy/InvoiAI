"use client";
// ============================================================
// SECURITY FIX (see SECURITY_FIXES_APPLIED.md item #2): the recovery
// access_token that Supabase puts in this page's URL fragment used to
// get written to localStorage and a JS-readable cookie so later
// requests could pick it up. It now stays in React state only, and is
// attached as an explicit Authorization header on the one
// /auth/reset-password call that needs it (see api/auth.ts). Nothing
// about this token ever touches storage.
// ============================================================
import Link from "next/link";
import "@/app/stitch-features.css";
import { useEffect, useState, useSyncExternalStore } from "react";
import { authApi } from "@/api/auth";
import { AuthCardLayout, AuthNotice, AuthPasswordField, BackToSignIn } from "@/components/auth/AuthStitchLayout";
import { getErrorMessage } from "@/api/client";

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
  const tokenMissing = !recoveryToken;

  useEffect(() => {
    if (recoveryToken) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, [recoveryToken]);

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    if (!recoveryToken) {
      setError("This reset link is invalid or expired. Request a new one.");
      return;
    }
    setBusy(true);
    try {
      await authApi.resetPassword(password, recoveryToken);
      setDone(true);
    } catch (e) {
      setError(getErrorMessage(e, "This reset link is invalid or expired. Request a new one."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthCardLayout
      title={done ? "Password updated" : "Set new password"}
      description={
        done
          ? "Your password has been changed. Sign in with the new password to continue."
          : "Enter a new password for your InvoiAI account. The reset link must still be valid."
      }
      footer={<BackToSignIn />}
    >
      {done ? (
        <div className="flex flex-col gap-space-md">
          <AuthNotice tone="success">Your password has been changed successfully.</AuthNotice>
          <Link
            href="/login"
            className="sf-focus flex h-11 min-h-[44px] w-full items-center justify-center rounded-lg bg-primary-container font-label-md text-label-md font-medium text-on-primary transition-all hover:bg-primary active:scale-[0.99]"
          >
            Continue to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-space-md">
          {tokenMissing && (
            <AuthNotice tone="error">
              This link is missing its reset token. Open it directly from the email instead of a bookmark or forward.
            </AuthNotice>
          )}

          <AuthPasswordField
            id="new-password"
            label="New password"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            placeholder="Enter new password"
            hint="At least 8 characters."
          />

          <AuthPasswordField
            id="confirm-password"
            label="Confirm password"
            value={confirm}
            onChange={setConfirm}
            autoComplete="new-password"
            placeholder="Confirm new password"
          />

          {error && <AuthNotice tone="error">{error}</AuthNotice>}

          <div className="pt-space-sm">
            <button
              type="submit"
              disabled={busy}
              aria-busy={busy}
              className="sf-focus flex h-11 min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-primary-container font-label-md text-label-md font-medium text-on-primary transition-all hover:bg-primary active:scale-[0.99] disabled:opacity-60"
            >
              {busy ? "Updating…" : "Reset password"}
            </button>
          </div>
        </form>
      )}
    </AuthCardLayout>
  );
}
