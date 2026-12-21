"use client";
// Login page — /login
//
// Approved Stitch frame: `52fe220c…` InvoiAI Standard Login (Split Brand View).
// Material states on the same frame: invalid credentials `7772ce78…`,
// forgot-password request `587e212b…`, enterprise SSO gateway `49910786…`.
// Form validation, the auth mutation and the redirect are unchanged.

import Link from "next/link";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useAuth } from "@/hooks/useAuth";
import GoogleSignInButton from "@/components/auth/GoogleSignInButton";
import { AuthPasswordField, AuthSplitLayout } from "@/components/auth/AuthStitchLayout";

const schema = z.object({
  email: z.string().email("Enter a valid email"),
  password: z.string().min(1, "Password is required"),
});
type FormData = z.infer<typeof schema>;

export default function LoginPage() {
  const { login, isLoggingIn } = useAuth();
  const { register, handleSubmit, setValue, control, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) });
  const password = useWatch({ control, name: "password" }) ?? "";
  const onSubmit = (data: FormData) => login(data);

  return (
    <AuthSplitLayout
      headline="Every decision has a source. Every source has an owner."
      subline="Return to the workspace where every payable has a clear next step."
      statusTitle="Control room access"
      statusLine="Secure sign in"
    >
      <header className="sfa-form-header">
        <h1 className="sfa-form-heading">Welcome back</h1>
        <p className="sfa-form-lede">
          Don&apos;t have an account? <Link href="/signup">Sign up free</Link>
        </p>
      </header>

      <div className="sfa-google-wrap">
        <GoogleSignInButton />
      </div>
      <div className="sfa-divider">
        <span>or sign in with email</span>
      </div>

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

        <div>
          <button type="submit" disabled={isLoggingIn} aria-busy={isLoggingIn} className="sfa-submit">
            <span>{isLoggingIn ? "Signing in…" : "Sign in"}</span>
            {!isLoggingIn && <span aria-hidden="true">→</span>}
          </button>
        </div>
      </form>
    </AuthSplitLayout>
  );
}

