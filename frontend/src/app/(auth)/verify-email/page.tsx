"use client";

import "@/app/stitch-features.css";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Suspense,
  useEffect,
  useRef,
  useState,
} from "react";
import type {
  ChangeEvent,
  ClipboardEvent,
  FormEvent,
  KeyboardEvent,
} from "react";
import { Loader2 } from "lucide-react";
import toast from "react-hot-toast";

import { authApi } from "@/api/auth";
import { getErrorMessage } from "@/api/client";
import { AuthCardLayout, AuthNotice, BackToSignIn } from "@/components/auth/AuthStitchLayout";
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
const RESEND_COOLDOWN_SECONDS = 60;

const EMPTY_DIGITS = Array.from(
  { length: OTP_LENGTH },
  () => "",
);

/**
 * Clock read kept outside the component so the React Compiler purity
 * rule does not mistake event-handler timing for render work.
 */
function currentTimeMs(): number {
  return Date.now();
}

type NoticeTone = "info" | "error" | "success";

function VerifyEmailContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const emailFromSignup = searchParams.get("email") || "";

  const [email, setEmail] = useState(emailFromSignup);
  const [digits, setDigits] = useState<string[]>(EMPTY_DIGITS);
  const [busy, setBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(OTP_TTL_SECONDS);
  const [cooldownLeft, setCooldownLeft] = useState(
    RESEND_COOLDOWN_SECONDS,
  );
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState<NoticeTone>("info");

  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const expiresAtRef = useRef(0);
  const cooldownUntilRef = useRef(0);

  const code = digits.join("");
  const complete = isCompleteOtp(code);
  const expired = secondsLeft <= 0;

  /*
   * `emailFromSignup` seeds the address and the field only appears when
   * the query is absent, so no synchronisation effect is needed.
   */

  /*
   * One timer drives both the code expiry and the resend cooldown.
   * Timestamps live in refs so a resend can restart either window
   * without restarting the interval.
   */
  useEffect(() => {
    expiresAtRef.current =
      Date.now() + OTP_TTL_SECONDS * 1000;
    cooldownUntilRef.current =
      Date.now() + RESEND_COOLDOWN_SECONDS * 1000;

    const tick = window.setInterval(() => {
      const now = currentTimeMs();

      setSecondsLeft(
        otpSecondsRemaining(expiresAtRef.current, now),
      );
      setCooldownLeft(
        Math.max(
          0,
          Math.ceil((cooldownUntilRef.current - now) / 1000),
        ),
      );
    }, 1000);

    return () => window.clearInterval(tick);
  }, []);

  function focusBox(index: number): void {
    const clamped = Math.min(
      Math.max(index, 0),
      OTP_LENGTH - 1,
    );
    inputRefs.current[clamped]?.focus();
  }

  function restartCodeWindow(now: number): void {
    expiresAtRef.current =
      now + OTP_TTL_SECONDS * 1000;
    setSecondsLeft(OTP_TTL_SECONDS);
  }

  function startCooldown(
    now: number,
    seconds: number,
  ): void {
    cooldownUntilRef.current =
      now + Math.max(0, seconds) * 1000;
    setCooldownLeft(Math.max(0, seconds));
  }

  function handleChange(
    index: number,
    event: ChangeEvent<HTMLInputElement>,
  ): void {
    const typed = normalizeOtpDigits(event.target.value);

    if (!typed) {
      setDigits((current) =>
        current.map((digit, position) =>
          position === index ? "" : digit,
        ),
      );
      return;
    }

    const next = [...digits];

    /*
     * Autofill and IME input can deliver more than one digit to a
     * single box. Fill from the current box onward.
     */
    for (
      let offset = 0;
      offset < typed.length && index + offset < OTP_LENGTH;
      offset += 1
    ) {
      next[index + offset] = typed[offset];
    }

    setDigits(next);

    const lastWritten = Math.min(
      index + typed.length,
      OTP_LENGTH - 1,
    );
    focusBox(lastWritten);
  }

  function handleKeyDown(
    index: number,
    event: KeyboardEvent<HTMLInputElement>,
  ): void {
    if (event.key === "Backspace") {
      if (digits[index]) {
        return;
      }

      event.preventDefault();

      if (index > 0) {
        setDigits((current) =>
          current.map((digit, position) =>
            position === index - 1 ? "" : digit,
          ),
        );
        focusBox(index - 1);
      }

      return;
    }

    if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      focusBox(index - 1);
    }

    if (
      event.key === "ArrowRight" &&
      index < OTP_LENGTH - 1
    ) {
      event.preventDefault();
      focusBox(index + 1);
    }
  }

  function handlePaste(
    event: ClipboardEvent<HTMLInputElement>,
  ): void {
    event.preventDefault();

    const pasted = distributeOtpDigits(
      event.clipboardData.getData("text"),
    );

    setDigits(pasted);

    const filled = pasted.filter(Boolean).length;
    focusBox(
      filled >= OTP_LENGTH ? OTP_LENGTH - 1 : filled,
    );
  }

  async function handleResendCode(): Promise<void> {
    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail) {
      setTone("error");
      setMessage(
        "Enter the email address you used to sign up.",
      );
      return;
    }

    setResendBusy(true);

    try {
      const response =
        await authApi.resendOtp(normalizedEmail);

      const retryAfter =
        response.retry_after_seconds ??
        RESEND_COOLDOWN_SECONDS;

      const now = currentTimeMs();

      startCooldown(now, retryAfter);

      if (response.code_sent) {
        restartCodeWindow(now);
        setDigits(EMPTY_DIGITS);
        setTone("info");
        setMessage(
          "A new six-digit code is on its way. Older codes no longer work.",
        );
        focusBox(0);
      } else if (retryAfter > 0) {
        setTone("info");
        setMessage(
          `Please wait ${formatOtpCountdown(retryAfter)} before requesting another code.`,
        );
      } else {
        setTone("info");
        setMessage(response.message);
      }
    } catch (error) {
      setTone("error");
      setMessage(
        getErrorMessage(
          error,
          "We couldn't send a new code. Please try again.",
        ),
      );
    } finally {
      setResendBusy(false);
    }
  }

  async function handleVerifyCode(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();

    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail) {
      setTone("error");
      setMessage(
        "Enter the email address you used to sign up.",
      );
      return;
    }

    if (!complete) {
      setTone("error");
      setMessage("Enter all six digits from the email.");
      focusBox(digits.findIndex((digit) => !digit));
      return;
    }

    setBusy(true);
    setMessage("");

    try {
      const response = await authApi.verifyOtp(
        normalizedEmail,
        code,
      );

      setTone("success");
      setMessage(
        response.message ||
          "Your email is verified. Taking you to sign in.",
      );
      toast.success("Email verified. Sign in to continue.");

      /*
       * Verification does not issue a session on purpose: the user
       * signs in with their password next.
       */
      router.replace("/login");
    } catch (error) {
      const errorCode = otpErrorCode(error);
      const text = getErrorMessage(
        error,
        "We couldn't verify that code. Please try again.",
      );

      setTone("error");
      setMessage(text);

      if (
        errorCode === "OTP_ALREADY_VERIFIED"
      ) {
        toast.success("Email already verified. Sign in to continue.");
        router.replace("/login");
        return;
      }

      if (
        errorCode === "OTP_INVALID" ||
        errorCode === "OTP_EXPIRED" ||
        errorCode === "OTP_LOCKED"
      ) {
        setDigits(EMPTY_DIGITS);
        focusBox(0);
      }

      /*
       * OTP_DELIVERY_FAILED keeps the same code usable, so leave the
       * boxes filled and let the user retry.
       */
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthCardLayout
      title="Verify your email"
      description={
        <>
          We sent a 6-digit verification code to{" "}
          <span className="font-title-sm text-title-sm text-on-surface">{email || "your email address"}</span>. Enter it below to continue.
        </>
      }
      footer={<BackToSignIn />}
    >
      <div className="flex flex-col items-center text-center">
        <div className="mb-space-lg flex h-12 w-12 items-center justify-center rounded-full border border-border-subtle bg-surface-container-low">
          <span aria-hidden="true" className="material-symbols-outlined text-primary-container">mail</span>
        </div>
      </div>

      {!email && (
        <div className="mb-space-md">
          <label className="mb-1 block font-title-sm text-title-sm text-on-surface" htmlFor="verify-email">
            Email address
          </label>
          <input
            id="verify-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@company.com"
            className="h-11 w-full rounded-lg border border-border-strong bg-surface-white pl-3.5 pr-3 text-body-md font-body-md text-on-surface placeholder:text-text-secondary focus:border-primary-container focus:outline-none focus:ring-2 focus:ring-primary-container/30"
          />
        </div>
      )}

      <form onSubmit={handleVerifyCode} noValidate className="flex flex-col gap-space-lg">
        <div>
          <div role="group" aria-label="6-digit verification code" aria-describedby="otp-expiry" className="grid grid-cols-6 gap-space-sm">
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
                aria-invalid={tone === "error" ? true : undefined}
                className={`tnum h-12 w-full rounded-lg border bg-surface-white text-center font-headline-sm text-headline-sm text-on-surface transition-all focus:border-primary-container focus:outline-none focus:ring-[3px] focus:ring-primary-container/25 ${
                  tone === "error" ? "border-[color:var(--danger)]" : "border-border-strong"
                }`}
                autoFocus={index === 0}
              />
            ))}
          </div>
        </div>

        <p id="otp-expiry" aria-live="polite" className={`text-center font-body-sm text-body-sm ${expired ? "text-[color:var(--danger)]" : "text-text-secondary"}`}>
          {expired ? "This code has expired. Request a new one." : `Code expires in ${formatOtpCountdown(secondsLeft)}`}
        </p>

        {message && (
          <AuthNotice tone={tone}>
            <span className="flex items-start gap-2">
              <span aria-hidden="true" className="material-symbols-outlined text-[16px]">{tone === "error" ? "error" : "check_circle"}</span>
              <span>{message}</span>
            </span>
          </AuthNotice>
        )}

        <button
          type="submit"
          disabled={busy || !complete || !email.trim()}
          aria-busy={busy}
          className="sf-focus flex h-11 min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-primary-container font-label-md text-label-md font-medium text-on-primary transition-all hover:bg-primary active:scale-[0.99] disabled:opacity-60"
        >
          {busy ? "Verifying…" : "Verify email"}
        </button>
      </form>

      <div className="mt-space-md flex items-center justify-center">
        <p className="font-body-md text-body-md text-text-secondary">
          Didn&apos;t receive the code?{" "}
          <button
            type="button"
            onClick={handleResendCode}
            disabled={resendBusy || !email.trim() || cooldownLeft > 0}
            aria-busy={resendBusy}
            className="sf-focus inline-flex min-h-[44px] items-center rounded px-1.5 font-label-md text-label-md font-semibold text-primary-container transition-colors hover:text-primary disabled:opacity-60"
          >
            {resendBusy ? "Sending…" : cooldownLeft > 0 ? `Resend in ${formatOtpCountdown(cooldownLeft)}` : "Resend code"}
          </button>
        </p>
      </div>

      <p className="mt-space-sm text-center font-body-sm text-body-sm text-text-secondary">
        Verification must be completed before you can access your finance workspace.
      </p>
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
