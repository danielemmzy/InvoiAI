"use client";
// Login page — /login
//
// Approved board: AUTH-02 "Welcome back" (Premium Screen Review p. 2, corrected
// boards-v2 panel 2). Email, Password with the inline Show control and the
// right-aligned Forgot password? link, the Sign in action and the
// "New to InvoiAI? Create an account" line. Validation, the auth mutation, the
// 401 message and the redirect are unchanged.

import Link from "next/link";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useAuth } from "@/hooks/useAuth";
import { getErrorMessage } from "@/api/client";
import { AuthBoardHeading, AuthBoardLayout, AuthBoardPasswordField } from "@/components/auth/AuthBoardLayout";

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
   * The server is the only authority: a 401 is reported as a credential
   * problem without disclosing whether the account exists.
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
    <AuthBoardLayout>
      <AuthBoardHeading title="Welcome back" lede="Sign in to your workspace" />

      {sessionExpired ? (
        <p data-anchor="session-expired" role="status" className="au-notice" data-tone="info">
          <span>Your session expired, so we signed you out. Sign in again to continue where you left off.</span>
        </p>
      ) : null}

      <form onSubmit={handleSubmit(onSubmit)} className="au-form-body" noValidate>
        <div className="au-field">
          <label htmlFor="login-email" className="au-label">
            Email
          </label>
          <input
            id="login-email"
            {...register("email")}
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? "login-email-error" : undefined}
            className="au-input"
          />
          {errors.email && (
            <p id="login-email-error" role="alert" className="au-error">
              {errors.email.message}
            </p>
          )}
        </div>

        <AuthBoardPasswordField
          id="login-password"
          label="Password"
          value={password}
          onChange={(value) => setValue("password", value, { shouldValidate: true })}
          autoComplete="current-password"
          placeholder="••••••••"
          error={errors.password?.message}
          labelAction={
            <Link href="/forgot-password" className="au-label-link">
              Forgot password?
            </Link>
          }
        />

        {formError ? (
          <p data-anchor="login-error" role="alert" className="au-notice" data-tone="error">
            <span>{formError}</span>
          </p>
        ) : null}

        <div className="au-actions">
          <button type="submit" disabled={isLoggingIn} aria-busy={isLoggingIn} className="au-submit">
            {isLoggingIn ? "Signing in…" : "Sign in"}
          </button>
          <p className="au-link-row">
            New to InvoiAI? <Link href="/signup">Create an account</Link>
          </p>
        </div>
      </form>
    </AuthBoardLayout>
  );
}
