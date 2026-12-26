"use client";
// Forgot-password request — /forgot-password
//
// V3 approved visual direction AUTH-04 "Reset request" (approved premium review
// board p3). Information architecture and copy follow the board exactly:
// title → one-line explanation → Account email → Send reset link → Back to sign in.
//
// Behaviour is the authoritative auth contract, unchanged: one POST to
// /auth/forgot-password. The response is non-enumerating — the server answers the
// same way whether or not the address exists — so this screen never states that
// an account exists and never claims a message was delivered.

import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { authApi } from "@/api/auth";
import { getErrorMessage } from "@/api/client";
import { AuthBoardHeading, AuthBoardLayout } from "@/components/auth/AuthBoardLayout";

const schema = z.object({
  email: z.string().trim().min(1, "Enter the email address for your account.").email("Enter a valid email address."),
});
type FormData = z.infer<typeof schema>;

/**
 * 429 is the only settled-refusal the contract distinguishes for this endpoint.
 * It is retryable after the stated wait, so it is reported as a wait, not a failure.
 */
function forgotPasswordError(status: number | undefined, message: string): string {
  if (status === 429) {
    return "Too many reset requests. Please wait a few minutes before trying again.";
  }
  return message;
}

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const [formError, setFormError] = useState("");
  const {
    register,
    handleSubmit,
    setError,
    getValues,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({ resolver: zodResolver(schema), mode: "onSubmit" });

  const onSubmit = async (data: FormData) => {
    setFormError("");
    try {
      await authApi.forgotPassword(data.email);
      setSent(true);
    } catch (error) {
      const code = (error as { response?: { status?: number } })?.response?.status;
      // A refused request leaves the field untouched and safe to correct.
      if (code === 400 || code === 422) {
        setError("email", { message: "That email address can't be used. Check it and try again." });
        return;
      }
      setFormError(
        forgotPasswordError(code, getErrorMessage(error, "We couldn't send the reset link. Please try again.")),
      );
    }
  };

  const submittedEmail = getValues("email");

  return (
    <AuthBoardLayout>
      <AuthBoardHeading title="Reset your password" lede="Enter your email to request a reset link." />

      {sent ? (
        <div className="au-form-body">
          <p className="au-notice" data-tone="success" role="status">
            <span>
              If an account exists for <strong data-anchor="reset-email">{submittedEmail}</strong>, you will receive a
              reset link shortly.
            </span>
          </p>
          <p className="au-hint" style={{ marginTop: 14 }}>
            The link expires, so use it when it arrives. You can request another one if it doesn&apos;t.
          </p>
          <div className="au-actions">
            <button
              type="button"
              className="au-submit"
              onClick={() => {
                setSent(false);
                reset({ email: "" });
              }}
            >
              Send another link
            </button>
          </div>
          <p className="au-link-row">
            <Link href="/login">Back to sign in</Link>
          </p>
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="au-form-body" noValidate>
          <div className="au-field">
            <label htmlFor="forgot-email" className="au-label">
              Account email
            </label>
            <input
              id="forgot-email"
              {...register("email")}
              type="email"
              autoComplete="email"
              placeholder="you@company.com"
              aria-invalid={errors.email ? true : undefined}
              aria-describedby={errors.email ? "forgot-email-error" : undefined}
              className="au-input"
            />
            {errors.email ? (
              <p id="forgot-email-error" role="alert" className="au-error">
                {errors.email.message}
              </p>
            ) : null}
          </div>

          {formError ? (
            <p className="au-notice" data-tone="error" role="alert">
              <span>{formError}</span>
            </p>
          ) : null}

          <div className="au-actions">
            <button type="submit" disabled={isSubmitting} aria-busy={isSubmitting} className="au-submit">
              {isSubmitting ? "Sending reset link…" : "Send reset link"}
            </button>
          </div>

          <div className="au-link-stack">
            <Link href="/login" className="au-link">
              Back to sign in
            </Link>
          </div>
        </form>
      )}
    </AuthBoardLayout>
  );
}
