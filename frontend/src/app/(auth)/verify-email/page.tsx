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
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import type { ChangeEvent, ClipboardEvent, FormEvent, KeyboardEvent } from "react";
import { Loader2 } from "lucide-react";

import { authApi } from "@/api/auth";
import { getErrorMessage } from "@/api/client";
import {
  AuthBanner,
  AuthButton,
  AuthCardLayout,
  AuthChip,
  AuthLinkButton,
  AuthSpinner,
  AuthStateCard,
  BackToSignIn,
} from "@/components/auth/AuthStitchLayout";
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
/* The approved frames draw "Resend code" enabled; the server owns the rate
   limit and returns retry_after_seconds, which drives the countdown below. */
const RESEND_COOLDOWN_FALLBACK_SECONDS = 60;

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
  /** 083a96a1 → 7605978e: success card, then the continue hand-off. */
  const [verified, setVerified] = useState(false);
  const [continued, setContinued] = useState(false);

  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const expiresAtRef = useRef(0);
  const cooldownUntilRef = useRef(0);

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
    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail) {
      setNotice({ tone: "error", text: "Enter the email address you used to sign up." });
      return;
    }

    setResendBusy(true);

    try {
      const response = await authApi.resendOtp(normalizedEmail);
      const retryAfter = response.retry_after_seconds ?? RESEND_COOLDOWN_FALLBACK_SECONDS;
      const now = currentTimeMs();

      startCooldown(now, retryAfter);

      if (response.code_sent) {
        restartCodeWindow(now);
        setDigits(EMPTY_DIGITS);
        setNotice({
          tone: "success",
          text: `A new verification code has been sent to ${normalizedEmail}.`,
        });
        focusBox(0);
      } else if (retryAfter > 0) {
        setNotice({
          tone: "warning",
          icon: "schedule",
          text: `Too many resend requests. Please wait ${formatOtpCountdown(retryAfter)} before requesting another code.`,
        });
      } else {
        setNotice({ tone: "info", text: response.message });
      }
    } catch (error) {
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
      await authApi.verifyOtp(normalizedEmail, code);
      /* Verification does not issue a session on purpose: the success card hands off to workspace setup and the user signs in with their password. */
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

      if (errorCode === "OTP_INVALID") {
        // 2ce1ebd9 keeps the entered digits and marks them invalid so a typo can be corrected.
        setNotice({ tone: "error", icon: "error", text: "Invalid verification code. Please check the code and try again." });
        focusBox(0);
        return;
      }

      if (errorCode === "OTP_EXPIRED") {
        setNotice({ tone: "warning", icon: "warning", text: "This verification code has expired. Request a new code to continue." });
        return;
      }

      if (errorCode === "OTP_LOCKED") {
        setNotice({ tone: "warning", icon: "lock", text });
        setDigits(EMPTY_DIGITS);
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
        footer={
          <p>
            <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 16, verticalAlign: "-3px", marginRight: 4 }}>
              lock
            </span>
            Protected by InvoiAI Enterprise Security
          </p>
        }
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
            Your email <strong>{email || "address"}</strong> is verified. Proceed to set up your InvoiAI AP workspace.
          </>
        }
        footer={
          <p>
            SOC 2 Type II Secured · <a href="/support">Need help?</a>
          </p>
        }
      >
        <AuthLinkButton href="/onboarding" variant="primary">
          Continue to workspace setup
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

  const locked = expired;

  return (
    <AuthCardLayout
      icon="mail"
      brand="compact"
      width="md"
      title="Verify your email"
      description={
        <>
          We sent a 6-digit verification code to{" "}
          <strong>{email || "your email address"}</strong>. Enter it below to continue.
        </>
      }
      footer={<BackToSignIn tone="muted" />}
    >
      {/* 2ce1ebd9 / 294fbf8f / 07dc82ce / 6b30629e: one banner slot, tone per state */}
      {notice && <AuthBanner tone={notice.tone} icon={notice.icon}>{notice.text}</AuthBanner>}

      {!email && (
        <div className="sfa-field" style={{ marginBottom: 16 }}>
          <label className="sfa-label" htmlFor="verify-email">
            Email address
          </label>
          <input
            id="verify-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@company.com"
            className="sfa-input"
            style={{ paddingRight: 14 }}
          />
        </div>
      )}

      <form onSubmit={handleVerifyCode} noValidate className="sfa-verify-form">
        <div>
          <div role="group" aria-label="6-digit verification code" aria-describedby="otp-expiry" className="sfa-otp-group">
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
                className="sfa-otp-input"
              />
            ))}
          </div>

          <p id="otp-expiry" aria-live="polite" className="sfa-otp-expiry" data-expired={expired}>
            {expired ? "This code has expired. Request a new one." : <>Code expires in {formatOtpCountdown(secondsLeft)}</>}
          </p>
        </div>

        {/* a28548d3 … Verification in Progress */}
        {busy ? (
          <AuthButton type="submit" variant="primary" disabled aria-busy={busy}>
            <AuthSpinner />
            <span>Verifying…</span>
          </AuthButton>
        ) : locked ? (
          /* 07dc82ce … Expired Verification Code */
          <AuthButton
            variant="primary"
            icon="refresh"
            onClick={() => void handleResendCode()}
            disabled={resendBusy || cooldownLeft > 0}
            aria-busy={resendBusy}
          >
            {resendBusy ? "Sending…" : cooldownLeft > 0 ? `Resend in ${formatOtpCountdown(cooldownLeft)}` : "Resend code"}
          </AuthButton>
        ) : (
          <AuthButton type="submit" variant="primary" disabled={!complete || !email.trim()} aria-busy={busy}>
            Verify email
          </AuthButton>
        )}
      </form>

      <div className="sfa-verify-foot">
        {/* 2b135151 … Resend Code in Progress */}
        {resendBusy ? (
          <>
            <span className="sfa-resend-status" role="status">
              <AuthSpinner />
              <span>Sending new code…</span>
            </span>
            <p className="sfa-otp-expiry">Please wait while we dispatch a fresh verification code to your inbox.</p>
          </>
        ) : (
          <div className="sfa-resend-row">
            <span>Didn&apos;t receive the code?</span>
            <button
              type="button"
              onClick={() => void handleResendCode()}
              disabled={!email.trim() || cooldownLeft > 0 || busy}
              className="sfa-resend-button"
            >
              {cooldownLeft > 0 && !busy ? `Resend in ${formatOtpCountdown(cooldownLeft)}` : "Resend code"}
            </button>
          </div>
        )}
      </div>
    </AuthCardLayout>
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
