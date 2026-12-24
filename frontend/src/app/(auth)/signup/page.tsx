"use client";
// Sign-up page — /signup
//
// Approved Stitch frame: `e48f68a0…` InvoiAI Standard Sign Up (Split Brand View).
// Schema, validation, the signup mutation and the verification redirect are
// unchanged; only the surface moved onto the approved layout.

import Link from "next/link";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useAuth } from "@/hooks/useAuth";
import GoogleSignInButton from "@/components/auth/GoogleSignInButton";
import { AuthPasswordField, AuthSplitLayout } from "@/components/auth/AuthStitchLayout";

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

  return (
    <AuthSplitLayout
      variant="signup"
      headline="Give every invoice a clear path forward."
      features={["Upload any invoice, any format", "Review structured document capture", "Set up a focused AP workspace"]}
      statusTitle="Start with the controls your team needs."
      statusAvatar="N"
    >
      <header className="sfa-form-header">
        <h1 className="sfa-form-heading">Create your account</h1>
        <p className="sfa-form-lede">Start your InvoiAI workspace</p>
      </header>

      <div className="sfa-google-wrap">
        <GoogleSignInButton />
      </div>
      <div className="sfa-divider">
        <span>or create an account with email</span>
      </div>

      <form
        className="sfa-form"
        noValidate
        onSubmit={handleSubmit((data) =>
          signup({ firstName: data.firstName, lastName: data.lastName, email: data.email, password: data.password, mobile: data.mobile }),
        )}
      >
        <div className="sfa-name-grid">
          <div className="sfa-field">
            <label htmlFor="signup-first-name" className="sfa-label">First name</label>
            <input
              id="signup-first-name"
              {...register("firstName")}
              type="text"
              autoComplete="given-name"
              placeholder="Ada"
              aria-invalid={errors.firstName ? true : undefined}
              aria-describedby={errors.firstName ? "signup-first-name-error" : undefined}
              className="sfa-input"
            />
            {errors.firstName && (
              <p id="signup-first-name-error" role="alert" className="sfa-error-text">{errors.firstName.message}</p>
            )}
          </div>
          <div className="sfa-field">
            <label htmlFor="signup-last-name" className="sfa-label">Last name</label>
            <input
              id="signup-last-name"
              {...register("lastName")}
              type="text"
              autoComplete="family-name"
              placeholder="Lovelace"
              aria-invalid={errors.lastName ? true : undefined}
              aria-describedby={errors.lastName ? "signup-last-name-error" : undefined}
              className="sfa-input"
            />
            {errors.lastName && (
              <p id="signup-last-name-error" role="alert" className="sfa-error-text">{errors.lastName.message}</p>
            )}
          </div>
        </div>

        <div className="sfa-field">
          <label htmlFor="signup-email" className="sfa-label">Email address</label>
          <input
            id="signup-email"
            {...register("email")}
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? "signup-email-error" : undefined}
            className="sfa-input"
          />
          {errors.email && <p id="signup-email-error" role="alert" className="sfa-error-text">{errors.email.message}</p>}
        </div>

        <AuthPasswordField
          id="signup-password"
          label="Password"
          value={password}
          onChange={(value) => setValue("password", value, { shouldValidate: true })}
          autoComplete="new-password"
          placeholder="At least 8 characters"
          error={errors.password?.message}
        />

        <div className="sfa-field">
          <label htmlFor="signup-mobile" className="sfa-label">
            Mobile number <span className="sfa-label-note">Optional</span>
          </label>
          <input
            id="signup-mobile"
            {...register("mobile")}
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            placeholder="+44 7700 900123"
            aria-invalid={errors.mobile ? true : undefined}
            aria-describedby={errors.mobile ? "signup-mobile-error" : "signup-mobile-hint"}
            className="sfa-input"
          />
          {errors.mobile ? (
            <p id="signup-mobile-error" role="alert" className="sfa-error-text">{errors.mobile.message}</p>
          ) : (
            <p id="signup-mobile-hint" className="sfa-hint">Include the country code. We verify your email, not your phone number.</p>
          )}
        </div>

        <div>
          <button type="submit" disabled={isSigningUp} aria-busy={isSigningUp} className="sfa-submit">
            {isSigningUp ? "Creating account…" : "Create account"}
          </button>
          <p className="sfa-form-lede" style={{ marginTop: 16, textAlign: "center" }}>
            Already have an account? <Link href="/login">Sign in</Link>
          </p>
          <p className="sfa-legal">By signing up, you agree to the Terms of Service and Privacy Policy.</p>
        </div>
      </form>
    </AuthSplitLayout>
  );
}
