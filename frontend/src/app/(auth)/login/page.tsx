"use client";
// Login page — /login
//
// Approved Stitch frame: `52fe220c…` InvoiAI Standard Login (Split Brand View).
// Material states on the same frame: invalid credentials `7772ce78…`,
// forgot-password request `587e212b…`, enterprise SSO gateway `49910786…`.
// Form validation, the auth mutation and the redirect are unchanged.

import Link from "next/link";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useAuth } from "@/hooks/useAuth";
import { getErrorMessage } from "@/api/client";
import GoogleSignInButton from "@/components/auth/GoogleSignInButton";
import { AuthPasswordField, AuthSplitLayout } from "@/components/auth/AuthStitchLayout";

const schema = z.object({
  email: z.string().email("Enter a valid email"),
  password: z.string().min(1, "Password is required"),
});
type FormData = z.infer<typeof schema>;

export default function LoginPage() {
  const { loginAsync, isLoggingIn } = useAuth();
  const [formError, setFormError] = useState("");
  /* The API client sends an expired session here with `?reason=session-expired`.
     Saying so is the difference between a security event and an unexplained
     logout. */
  const [sessionExpired, setSessionExpired] = useState(false);
  useEffect(() => {
    let active = true;
    void (async () => {
      const reason = new URLSearchParams(window.location.search).get("reason");
      if (active && reason === "session-expired") setSessionExpired(true);
    })();
    return () => { active = false; };
  }, []);
  const { register, handleSubmit, setValue, control, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) });
  const password = useWatch({ control, name: "password" }) ?? "";
  /*
   * Approved frame `7772ce78…` draws an in-form invalid-credentials state. The
   * server is the only authority: a 401 is reported as a credential problem
   * without disclosing whether the account exists.
   */
  const onSubmit = async (data: FormData) => {
    setFormError("");
    try {
      await loginAsync(data);
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response?.status;
      if (status === 401) {
        setFormError("The email or password is incorrect. Check them and try again.");
        return;
      }
      setFormError(getErrorMessage(error, "We couldn't sign you in. Please try again."));
    }
  };

  return (
    <AuthSplitLayout
      headline="Every decision has a source. Every source has an owner."
      subline="Return to the workspace where every payable has a clear next step."
      statusTitle="Control room access"
      statusLine="Secure sign in"
    >
      <header className="sfa-form-header">
        <h1 className="sfa-form-heading">Welcome back</h1>
        <p className="sfa-form-lede">Sign in to your workspace</p>
      </header>

      <div className="sfa-google-wrap">
        <GoogleSignInButton />
      </div>
      <div className="sfa-divider">
        <span>or sign in with email</span>
      </div>

      {sessionExpired ? (
        <p data-anchor="session-expired" role="status" className="sfa-banner" data-tone="info">
          Your session expired, so we signed you out. Sign in again to continue where you left off.
        </p>
      ) : null}

      <form onSubmit={handleSubmit(onSubmit)} className="sfa-form" noValidate>
        <div className="sfa-field">
          <label htmlFor="login-email" className="sfa-label">
            Email address
          </label>
          <input
            id="login-email"
            {...register("email")}
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? "login-email-error" : undefined}
            className="sfa-input"
          />
          {errors.email && (
            <p id="login-email-error" role="alert" className="sfa-error-text">
              {errors.email.message}
            </p>
          )}
        </div>

        <AuthPasswordField
          id="login-password"
          label="Password"
          value={password}
          onChange={(value) => setValue("password", value, { shouldValidate: true })}
          autoComplete="current-password"
          placeholder="••••••••"
          error={errors.password?.message}
          labelAction={
            <Link href="/forgot-password" className="text-xs font-medium text-[color:var(--auth-accent)] transition-colors hover:text-[color:var(--auth-accent-hover)]">
              Forgot password?
            </Link>
          }
        />

        {formError ? (
          <p data-anchor="login-error" role="alert" className="sfa-form-error">
            <span aria-hidden="true" className="material-symbols-outlined">
              error
            </span>
            <span>{formError}</span>
          </p>
        ) : null}

        <div>
          <button type="submit" disabled={isLoggingIn} aria-busy={isLoggingIn} className="sfa-submit">
            <span>{isLoggingIn ? "Signing in…" : "Sign in"}</span>
            {!isLoggingIn && <span aria-hidden="true">→</span>}
          </button>
          <p className="sfa-form-lede" style={{ marginTop: 16, textAlign: "center" }}>
            New to InvoiAI? <Link href="/signup">Create an account</Link>
          </p>
        </div>
      </form>
    </AuthSplitLayout>
  );
}

