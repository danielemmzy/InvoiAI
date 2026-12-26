"use client";

// Approved frames this page implements (docs/product-audit/BATCH_3_INVENTORY.md):
//   527742fd 08_Email_Verification — Default Code Entry        (canonical card)
//   2ce1ebd9 Invalid Verification Code                          (error code state)
//   2b135151 Resend Code in Progress                            (sending pill)
//   6b30629e Resend Code Successful                             (success banner)
//   294fbf8f Resend Rate Limit Reached                          (warning + countdown)
//   a28548d3 Verification in Progress                           (locked fields)
//   37d274a4 Verification Failed                                (terminal card)
//   083a96a1 Verification Successful                            (terminal card)
//   7605978e Continue After Successful Verification             (terminal card)
//   07dc82ce Expired Verification Code                          (disabled fields + resend)

import "@/app/stitch-features.css";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import type { ChangeEvent, ClipboardEvent, FormEvent, KeyboardEvent } from "react";
import { Loader2 } from "lucide-react";

import { authApi } from "@/api/auth";
import { getErrorMessage } from "@/api/client";
import {
  AuthBanner,
  AuthButton,
  AuthChip,
  AuthLinkButton,
  AuthStateCard,
} from "@/components/auth/AuthStitchLayout";
import { AuthBoardHeading, AuthBoardLayout } from "@/components/auth/AuthBoardLayout";
import {
  OTP_LENGTH,
  distributeOtpDigits,
  formatOtpCountdown,
  isCompleteOtp,
  normalizeOtpDigits,
  otpErrorCode,
  otpSecondsRemaining,
} from "@/lib/otp";

const OTP_TTL_SECONDS = 10 * 60;
/* The approved frames draw "Resend code" enabled and the server owns the rate
   limit: only a cooldown it actually returns (`retry_after_seconds > 0`) may
   disable the control. Nothing here invents a lock. */

const EMPTY_DIGITS = Array.from({ length: OTP_LENGTH }, () => "");

/** Clock read kept outside the component so the React Compiler purity rule does not mistake event-handler timing for render work. */
function currentTimeMs(): number {
  return Date.now();
}

type Notice = { tone: "error" | "warning" | "success" | "info"; text: string; icon?: string };

function VerifyEmailContent() {
  const searchParams = useSearchParams();

  const emailFromSignup = searchParams.get("email") || "";

  const [email, setEmail] = useState(emailFromSignup);
  const [digits, setDigits] = useState<string[]>(EMPTY_DIGITS);
  const [busy, setBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(OTP_TTL_SECONDS);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** 37d274a4: a transport or server failure owns the whole card. */
  const [failed, setFailed] = useState(false);
  /** OTP_LOCKED: the server refuses further attempts until a new code is issued. */
  const [lockedOut, setLockedOut] = useState(false);
  /** 083a96a1 → 7605978e: success card, then the continue hand-off. */
  const [verified, setVerified] = useState(false);
  const [continued, setContinued] = useState(false);

  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const expiresAtRef = useRef(0);
  const cooldownUntilRef = useRef(0);
  /* The resend answer belongs to the address that was submitted; a response that
     lands after the field has changed must not be shown as its result. */
  const emailRef = useRef(email);
  useEffect(() => {
    emailRef.current = email;
  }, [email]);

  const code = digits.join("");
  const complete = isCompleteOtp(code);
  const expired = secondsLeft <= 0;
  const invalidCode = notice?.tone === "error" && notice.icon === "error";

  /* `emailFromSignup` seeds the address and the field only appears when the query is absent, so no synchronisation effect is needed. */

  /* One timer drives both the code expiry and the resend cooldown. Timestamps live in refs so a resend can restart either window without restarting the interval. */
  useEffect(() => {
    expiresAtRef.current = Date.now() + OTP_TTL_SECONDS * 1000;

    const tick = window.setInterval(() => {
      const now = currentTimeMs();

      setSecondsLeft(otpSecondsRemaining(expiresAtRef.current, now));
      setCooldownLeft(Math.max(0, Math.ceil((cooldownUntilRef.current - now) / 1000)));
    }, 1000);

    return () => window.clearInterval(tick);
  }, []);

  function focusBox(index: number): void {
    const clamped = Math.min(Math.max(index, 0), OTP_LENGTH - 1);
    inputRefs.current[clamped]?.focus();
  }

  function restartCodeWindow(now: number): void {
    expiresAtRef.current = now + OTP_TTL_SECONDS * 1000;
    setSecondsLeft(OTP_TTL_SECONDS);
  }

  function startCooldown(now: number, seconds: number): void {
    cooldownUntilRef.current = now + Math.max(0, seconds) * 1000;
    setCooldownLeft(Math.max(0, seconds));
  }

  function handleChange(index: number, event: ChangeEvent<HTMLInputElement>): void {
    const typed = normalizeOtpDigits(event.target.value);

    if (!typed) {
      setDigits((current) => current.map((digit, position) => (position === index ? "" : digit)));
      return;
    }

    const next = [...digits];

    /* Autofill and IME input can deliver more than one digit to a single box. Fill from the current box onward. */
    for (let offset = 0; offset < typed.length && index + offset < OTP_LENGTH; offset += 1) {
      next[index + offset] = typed[offset];
    }

    setDigits(next);
    setNotice(null);

    const lastWritten = Math.min(index + typed.length, OTP_LENGTH - 1);
    focusBox(lastWritten);
  }

  function handleKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Backspace") {
      if (digits[index]) return;

      event.preventDefault();

      if (index > 0) {
        setDigits((current) => current.map((digit, position) => (position === index - 1 ? "" : digit)));
        focusBox(index - 1);
      }

      return;
    }

    if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      focusBox(index - 1);
    }

    if (event.key === "ArrowRight" && index < OTP_LENGTH - 1) {
      event.preventDefault();
      focusBox(index + 1);
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement>): void {
    event.preventDefault();

    const pasted = distributeOtpDigits(event.clipboardData.getData("text"));
    setDigits(pasted);

    const filled = pasted.filter(Boolean).length;
    focusBox(filled >= OTP_LENGTH ? OTP_LENGTH - 1 : filled);
  }

  async function handleResendCode(): Promise<void> {
    const submittedEmail = email.trim().toLowerCase();

    if (!submittedEmail) {
      setNotice({ tone: "error", text: "Enter the email address you used to sign up." });
      return;
    }

    setResendBusy(true);

    try {
      const response = await authApi.resendOtp(submittedEmail);

      /* The answer is bound to the address that was submitted. If the field has
         changed while the request was in flight, this result describes another
         address and must not be presented as the answer for the current one. */
      if (emailRef.current.trim().toLowerCase() !== submittedEmail) return;

      /* `null` means "no cooldown" in the contract, not "use a default". */
      const retryAfter = Math.max(0, Number(response.retry_after_seconds ?? 0) || 0);
      const now = currentTimeMs();
      const sent = response.code_sent === true;

      if (sent) {
        /* A real code was issued: recover any expired/locked context so the new
           code can be entered, and name the address the server confirmed. */
        setLockedOut(false);
        restartCodeWindow(now);
        setDigits(EMPTY_DIGITS);
        setNotice({ tone: "success", text: `A new verification code has been sent to ${submittedEmail}.` });
        focusBox(0);
      } else if (retryAfter > 0) {
        setNotice({
          tone: "warning",
          icon: "schedule",
          text: `${response.message} You can request another code in ${formatOtpCountdown(retryAfter)}.`,
        });
      } else {
        /* The live contract answers an accepted resend generically while it
           dispatches in the background (`code_sent:false`, no cooldown). The
           user must be able to enter the new code even when the previous code
           expired, so the entry context is restored — without this screen
           claiming a delivery to the address. */
        setLockedOut(false);
        restartCodeWindow(now);
        setDigits(EMPTY_DIGITS);
        setNotice({
          tone: "info",
          text: typeof response.message === "string" && response.message.trim()
            ? response.message
            : "If an account is waiting for verification, a new six-digit code has been sent.",
        });
        focusBox(0);
      }

      if (retryAfter > 0) startCooldown(now, retryAfter);
    } catch (error) {
      if (emailRef.current.trim().toLowerCase() !== submittedEmail) return;
      setNotice({
        tone: "error",
        text: getErrorMessage(error, "We couldn't send a new code. Please try again."),
      });
    } finally {
      setResendBusy(false);
    }
  }

  async function handleVerifyCode(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail) {
      setNotice({ tone: "error", text: "Enter the email address you used to sign up." });
      return;
    }

    if (!complete) {
      setNotice({ tone: "error", text: "Enter all six digits from the email." });
      focusBox(digits.findIndex((digit) => !digit));
      return;
    }

    setBusy(true);
    setNotice(null);
    setFailed(false);

    try {
      const response = await authApi.verifyOtp(normalizedEmail, code);

      /*
       * Only an explicit `verified: true` from the backend counts. Anything
       * else is an unconfirmed outcome and must not be presented as success.
       */
      if (response?.verified !== true) {
        setNotice({
          tone: "error",
          icon: "error",
          text: "We couldn't confirm that verification. Please try again.",
        });
        return;
      }

      /* Verification does not issue a session: the success card hands off to
         real sign-in, and workspace setup is reached after signing in. */
      setVerified(true);
    } catch (error) {
      const errorCode = otpErrorCode(error);
      const text = getErrorMessage(error, "We couldn't verify that code. Please try again.");

      if (errorCode === "OTP_ALREADY_VERIFIED") {
        setVerified(true);
        return;
      }

      if (errorCode === "OTP_DELIVERY_FAILED") {
        setFailed(true);
        return;
      }

      /*
       * The server message is the contract: it carries the remaining-attempt
       * count on OTP_INVALID and is the only authority on expiry.
       * 2ce1ebd9 keeps the entered digits and marks them invalid so a typo can
       * be corrected.
       */
      if (errorCode === "OTP_INVALID") {
        setNotice({ tone: "error", icon: "error", text });
        focusBox(0);
        return;
      }

      if (errorCode === "OTP_EXPIRED") {
        setNotice({ tone: "warning", icon: "warning", text });
        return;
      }

      if (errorCode === "OTP_LOCKED") {
        setNotice({ tone: "warning", icon: "lock", text });
        setDigits(EMPTY_DIGITS);
        setLockedOut(true);
        return;
      }

      /* OTP_DELIVERY_FAILED keeps the same code usable, so leave the boxes filled and let the user retry. */
      setNotice({ tone: "error", icon: "error", text });
    } finally {
      setBusy(false);
    }
  }

  // ── 083a96a1 … Verification Successful ──────────────────────────────────
  if (verified && !continued) {
    return (
      <AuthStateCard
        tone="success"
        icon="check_circle"
        title="Email verified"
        description="Your email address has been verified successfully."
        footer={<p>You will sign in with your new account to continue.</p>}
      >
        <AuthButton variant="primary" icon="arrow_forward" onClick={() => setContinued(true)}>
          Continue
        </AuthButton>
      </AuthStateCard>
    );
  }

  // ── 7605978e … Continue After Successful Verification ───────────────────
  if (verified && continued) {
    return (
      <AuthStateCard
        tone="success"
        icon="check_circle"
        chip={<AuthChip tone="success" icon="verified">Email Verified</AuthChip>}
        title="You&rsquo;re all set"
        description={
          <>
            Your email <strong>{email || "address"}</strong> is verified. Sign in to continue and set up your InvoiAI AP
            workspace.
          </>
        }
        footer={
          <p>
            Need help? <a href="/support">Contact Support</a>
          </p>
        }
      >
        {/* Workspace setup is a protected route: sign-in must happen first. */}
        <AuthLinkButton href="/login" variant="primary">
          Sign in to continue
        </AuthLinkButton>
      </AuthStateCard>
    );
  }

  // ── 37d274a4 … Verification Failed ──────────────────────────────────────
  if (failed) {
    return (
      <AuthStateCard
        tone="error"
        icon="mark_email_unread"
        title="Email verification failed"
        description="We couldn't complete the verification for your enterprise account."
        footer={
          <p>
            Still having trouble? <a href="/support">Contact AP Support</a>
          </p>
        }
      >
        <AuthBanner tone="error">
          Verification failed due to a network or server error. Please try again.
        </AuthBanner>
        <AuthButton variant="primary" icon="refresh" onClick={() => setFailed(false)}>
          Retry verification
        </AuthButton>
        <AuthLinkButton href="/login" variant="secondary" icon="arrow_back">
          Back to Sign In
        </AuthLinkButton>
      </AuthStateCard>
    );
  }

  const locked = expired || lockedOut;

  /* Approved board AUTH-03 (Premium Screen Review p. 3, corrected boards-v2):
     brand panel left, the verification form right — Email address field, the
     labelled Verification code row, a full-width Verify email action, a
     full-width Resend code action and the centred Change email link. */
  return (
    <AuthBoardLayout>
      <AuthBoardHeading title="Verify your email" lede="Secure access to your InvoiAI workspace." />

      <form onSubmit={handleVerifyCode} noValidate className="au-form-body">
        {/* 2ce1ebd9 / 294fbf8f / 07dc82ce / 6b30629e: one banner slot, tone per state */}
        {notice ? (
          <p className="au-notice au-notice--compact" data-tone={notice.tone} role={notice.tone === "error" || notice.tone === "warning" ? "alert" : "status"} style={{ marginTop: 0, marginBottom: 14 }}>
            <span>{notice.text}</span>
          </p>
        ) : null}

        <div className="au-field">
          <label htmlFor="verify-email" className="au-label">
            Email address
          </label>
          <input
            id="verify-email"
            type="email"
            name="email"
            autoComplete="email"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              setNotice(null);
            }}
            placeholder="you@company.com"
            className="au-input"
          />
        </div>

        <div className="au-field" style={{ marginTop: 18 }}>
          <span className="au-label" id="verify-code-label">
            Verification code
          </span>
          <div role="group" aria-labelledby="verify-code-label" aria-describedby="otp-expiry" className="au-otp" data-invalid={invalidCode ? "true" : undefined}>
            {digits.map((digit, index) => (
              <input
                key={index}
                ref={(element) => {
                  inputRefs.current[index] = element;
                }}
                value={digit}
                onChange={(event) => handleChange(index, event)}
                onKeyDown={(event) => handleKeyDown(index, event)}
                onPaste={handlePaste}
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={1}
                autoComplete={index === 0 ? "one-time-code" : "off"}
                aria-label={`Digit ${index + 1} of 6`}
                aria-invalid={invalidCode ? true : undefined}
                disabled={busy || locked}
              />
            ))}
          </div>
          <p id="otp-expiry" aria-live="polite" className={expired ? "au-otp-note" : "au-sr"} data-expired={expired}>
            {expired ? "This code has expired. Request a new one." : <>Code expires in {formatOtpCountdown(secondsLeft)}</>}
          </p>
        </div>

        <div className="au-actions">
          {/* a28548d3 … Verification in Progress */}
          {busy ? (
            <button type="submit" disabled aria-busy={busy} className="au-submit">
              Verifying…
            </button>
          ) : locked ? (
            /* 07dc82ce … Expired Verification Code */
            <button
              type="button"
              onClick={() => void handleResendCode()}
              disabled={resendBusy || cooldownLeft > 0}
              aria-busy={resendBusy}
              className="au-submit"
            >
              {resendBusy ? "Sending…" : cooldownLeft > 0 ? `Resend in ${formatOtpCountdown(cooldownLeft)}` : "Resend code"}
            </button>
          ) : (
            <button type="submit" disabled={!complete || !email.trim()} aria-busy={busy} className="au-submit">
              Verify email
            </button>
          )}

          {/* 2b135151 … Resend Code in Progress */}
          {!locked ? (
            <button
              type="button"
              onClick={() => void handleResendCode()}
              disabled={!email.trim() || cooldownLeft > 0 || busy}
              className="au-secondary"
            >
              {resendBusy ? "Sending new code…" : cooldownLeft > 0 ? `Resend in ${formatOtpCountdown(cooldownLeft)}` : "Resend code"}
            </button>
          ) : null}
        </div>

        <div className="au-link-stack" style={{ marginTop: 6 }}>
          <Link href="/signup" className="au-link">
            Change email
          </Link>
        </div>
      </form>
    </AuthBoardLayout>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense
      fallback={
        <div className="spinner-page">
          <Loader2 size={24} className="animate-spin" />
          <span className="spinner-label">Loading verification…</span>
        </div>
      }
    >
      <VerifyEmailContent />
    </Suspense>
  );
}
