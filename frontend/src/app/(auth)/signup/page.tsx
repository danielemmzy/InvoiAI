"use client";
// Sign-up page — /signup
//
// Approved board: AUTH-01 "Create your account" (Premium Screen Review p. 2,
// corrected boards-v2 panel 1). Schema, validation, the signup mutation and the
// verification redirect are unchanged; only the surface follows the board.

import Link from "next/link";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useAuth } from "@/hooks/useAuth";
import { AuthBoardHeading, AuthBoardLayout, AuthBoardPasswordField } from "@/components/auth/AuthBoardLayout";

const E164 = /^\+[1-9]\d{7,14}$/;

const schema = z.object({
  firstName: z.string().trim().min(1, "First name is required").max(100, "Use 100 characters or fewer"),
  lastName: z.string().trim().min(1, "Last name is required").max(100, "Use 100 characters or fewer"),
  email: z.string().email("Enter a valid email"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  mobile: z
    .string()
    .trim()
    .refine((value) => !value || E164.test(value.replace(/[\s-]/g, "")), "Include a country code, for example +447700900123"),
});

type FormData = z.infer<typeof schema>;

export default function SignupPage() {
  const { signup, isSigningUp } = useAuth();
  const { register, handleSubmit, setValue, control, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { mobile: "" },
  });
  const password = useWatch({ control, name: "password" }) ?? "";
  /* AUTH-01 draws the terms acknowledgement as a field of the form. It is a
     client-side gate only: no new backend field and no new contract. */
  const [agreed, setAgreed] = useState(false);
  const [termsError, setTermsError] = useState("");

  return (
    <AuthBoardLayout offset="tall">
      <AuthBoardHeading title="Create your account" lede="Start your InvoiAI workspace" />

      <form
        className="au-form-body"
        noValidate
        onSubmit={handleSubmit((data) => {
          if (!agreed) {
            setTermsError("Confirm you agree to the terms to continue.");
            return;
          }
          setTermsError("");
          signup({ firstName: data.firstName, lastName: data.lastName, email: data.email, password: data.password, mobile: data.mobile });
        })}
      >
        <div className="au-name-grid">
          <div className="au-field">
            <label htmlFor="signup-first-name" className="au-label">First name</label>
            <input
              id="signup-first-name"
              {...register("firstName")}
              type="text"
              autoComplete="given-name"
              placeholder="First name"
              aria-invalid={errors.firstName ? true : undefined}
              aria-describedby={errors.firstName ? "signup-first-name-error" : undefined}
              className="au-input"
            />
            {errors.firstName && (
              <p id="signup-first-name-error" role="alert" className="au-error">{errors.firstName.message}</p>
            )}
          </div>
          <div className="au-field">
            <label htmlFor="signup-last-name" className="au-label">Last name</label>
            <input
              id="signup-last-name"
              {...register("lastName")}
              type="text"
              autoComplete="family-name"
              placeholder="Last name"
              aria-invalid={errors.lastName ? true : undefined}
              aria-describedby={errors.lastName ? "signup-last-name-error" : undefined}
              className="au-input"
            />
            {errors.lastName && (
              <p id="signup-last-name-error" role="alert" className="au-error">{errors.lastName.message}</p>
            )}
          </div>
        </div>

        <div className="au-field" style={{ marginTop: 14 }}>
          <label htmlFor="signup-email" className="au-label">Work email</label>
          <input
            id="signup-email"
            {...register("email")}
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? "signup-email-error" : undefined}
            className="au-input"
          />
          {errors.email && <p id="signup-email-error" role="alert" className="au-error">{errors.email.message}</p>}
        </div>

        <AuthBoardPasswordField
          id="signup-password"
          label="Password"
          value={password}
          onChange={(value) => setValue("password", value, { shouldValidate: true })}
          autoComplete="new-password"
          placeholder="At least 8 characters"
          error={errors.password?.message}
        />

        <div className="au-field" style={{ marginTop: 14 }}>
          <label htmlFor="signup-mobile" className="au-label">
            Mobile <span className="au-label-note">(optional)</span>
          </label>
          <input
            id="signup-mobile"
            {...register("mobile")}
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            placeholder="+44 7700 900123"
            aria-invalid={errors.mobile ? true : undefined}
            aria-describedby={errors.mobile ? "signup-mobile-error" : undefined}
            className="au-input"
          />
          {errors.mobile ? (
            <p id="signup-mobile-error" role="alert" className="au-error">{errors.mobile.message}</p>
          ) : null}
        </div>

        <div className="au-field" style={{ marginTop: 14 }}>
          <span className="au-label" id="signup-terms-label">Terms agreement</span>
          <label className="au-check-row" htmlFor="signup-terms">
            <input
              id="signup-terms"
              type="checkbox"
              checked={agreed}
              onChange={(event) => {
                setAgreed(event.target.checked);
                if (event.target.checked) setTermsError("");
              }}
              aria-describedby={termsError ? "signup-terms-error" : undefined}
            />
            <span>I agree to the terms</span>
          </label>
          {termsError && (
            <p id="signup-terms-error" role="alert" className="au-error">{termsError}</p>
          )}
        </div>

        <div className="au-actions">
          <button type="submit" disabled={isSigningUp} aria-busy={isSigningUp} className="au-submit">
            {isSigningUp ? "Creating account…" : "Create account"}
          </button>
          <p className="au-link-row">
            Already have an account? <Link href="/login">Sign in</Link>
          </p>
        </div>
      </form>
    </AuthBoardLayout>
  );
}
