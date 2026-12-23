"use client";

import "@/app/stitch-features.css";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, ShieldCheck } from "lucide-react";
import { authApi, type MfaFactor } from "@/api/auth";
import { getErrorMessage } from "@/api/client";
import { useAppStore } from "@/store/useAppStore";
import { workspacesApi } from "@/api/workspaces";
import { mfaQrImageSource } from "@/lib/mfa-qr";

type Enrollment = {
  factor_id: string;
  friendly_name: string;
  qr_code: string | null;
  secret: string | null;
  uri: string | null;
};

const primaryButton =
  "sf-focus inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary-container px-4 font-label-md text-label-md font-medium text-on-primary transition-all hover:bg-primary active:scale-[0.99] disabled:opacity-60";
const secondaryButton =
  "sf-focus inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-border-strong bg-surface-white px-4 font-label-md text-label-md font-medium text-on-surface transition-colors hover:bg-surface-container-low disabled:opacity-60";
const textInput =
  "h-11 w-full rounded-lg border border-border-strong bg-surface-white pl-3.5 pr-3 font-body-md text-body-md text-on-surface placeholder:text-text-secondary focus:border-primary-container focus:outline-none focus:ring-2 focus:ring-primary-container/30";

function MfaPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [factors, setFactors] = useState<MfaFactor[]>([]);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [factorId, setFactorId] = useState("");
  const [code, setCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [stepUpFresh, setStepUpFresh] = useState(false);
  const [recoveryAccess, setRecoveryAccess] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const verifiedFactors = factors.filter((factor) => factor.status === "verified" && factor.type === "totp");
  const pendingFactors = factors.filter((factor) => factor.status === "unverified");
  const needsEnrollment = searchParams.get("mode") === "enroll" || verifiedFactors.length === 0;

  const loadFactors = useCallback(async () => {
    const result = await authApi.mfaFactors();
    setFactors(result.factors);
    setStepUpFresh(result.step_up_fresh);
    setFactorId((current) => current || result.factors.find((factor) => factor.status === "verified")?.id || "");
  }, []);

  useEffect(() => {
    let active = true;
    authApi.mfaFactors()
      .then((result) => {
        if (!active) return;
        setFactors(result.factors);
        setStepUpFresh(result.step_up_fresh);
        setFactorId(result.factors.find((factor) => factor.status === "verified")?.id || "");
      })
      .catch((reason: unknown) => {
        if (active) setError(getErrorMessage(reason, "Could not load authenticator settings."));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function startEnrollment() {
    setBusy(true);
    setError("");
    try {
      const result = await authApi.mfaEnroll("InvoiAI authenticator");
      setEnrollment(result);
      const challenge = await authApi.mfaChallenge(result.factor_id);
      setChallengeId(challenge.challenge_id);
    } catch (reason) {
      setError(getErrorMessage(reason, "Could not start authenticator setup."));
    } finally {
      setBusy(false);
    }
  }

  async function startChallenge(targetFactorId = enrollment?.factor_id || factorId) {
    if (!targetFactorId) {
      setError("Choose an authenticator before starting verification.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await authApi.mfaChallenge(targetFactorId);
      setChallengeId(result.challenge_id);
    } catch (reason) {
      setError(getErrorMessage(reason, "Could not start the verification challenge."));
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const currentFactorId = enrollment?.factor_id || factorId;
    if (!challengeId || !currentFactorId) {
      setError("Start a verification challenge before entering your authenticator code.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await authApi.mfaVerify(currentFactorId, challengeId, code);
      setChallengeId(null);
      setCode("");
      setEnrollment(null);
      setStepUpFresh(true);
      if (result.recovery_codes?.length) {
        setRecoveryCodes(result.recovery_codes);
      } else {
        await loadFactors();
      }
    } catch (reason) {
      setError(getErrorMessage(reason, "That authenticator code was not accepted."));
    } finally {
      setBusy(false);
    }
  }

  async function useRecoveryCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await authApi.mfaRecovery(recoveryCode);
      setRecoveryAccess(true);
      setRecoveryCode("");
    } catch (reason) {
      setError(getErrorMessage(reason, "That recovery code is invalid or has already been used."));
    } finally {
      setBusy(false);
    }
  }

  async function regenerateCodes() {
    setBusy(true);
    setError("");
    try {
      const result = await authApi.mfaRegenerateRecoveryCodes();
      setRecoveryCodes(result.recovery_codes);
    } catch (reason) {
      setError(getErrorMessage(reason, "Could not replace your recovery codes."));
    } finally {
      setBusy(false);
    }
  }

  async function removeFactor(id: string) {
    const factor = factors.find((item) => item.id === id);
    if (!factor) return;
    if (!window.confirm(`Remove ${factor.friendly_name || "this authenticator"}?`)) return;
    setBusy(true);
    setError("");
    try {
      await authApi.mfaRemoveFactor(id);
      setEnrollment(null);
      setChallengeId(null);
      await loadFactors();
    } catch (reason) {
      setError(getErrorMessage(reason, "Could not remove this authenticator."));
    } finally {
      setBusy(false);
    }
  }

  async function continueToWorkspace() {
    setBusy(true);
    setError("");
    try {
      const profile = await authApi.getMe();
      useAppStore.getState().setAuth(profile);
      const workspaces = await workspacesApi.list();
      const savedId = localStorage.getItem("active_workspace_id");
      const selected = workspaces.find((workspace) => workspace.id === savedId) || workspaces[0];
      useAppStore.getState().setActiveWorkspace(selected || null);

      const mfaReturn = sessionStorage.getItem("invoiai:mfa-return-to");
      sessionStorage.removeItem("invoiai:mfa-return-to");
      const next = mfaReturn && mfaReturn.startsWith("/") && !mfaReturn.startsWith("//") && !mfaReturn.startsWith("/mfa")
        ? mfaReturn
        : selected ? "/dashboard" : "/onboarding";
      router.replace(next);
    } catch (reason) {
      setError(getErrorMessage(reason, "Authenticator verified, but we could not load your workspace."));
    } finally {
      setBusy(false);
    }
  }

  async function copyRecoveryCodes() {
    if (!recoveryCodes) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
    } catch {
      setError("Copy was unavailable. Select and copy the codes below.");
    }
  }

  const beginChallengeForSelectedFactor = verifiedFactors.length > 0 && !challengeId && !enrollment;

  return (
    <div className="flex min-h-screen flex-col bg-page-bg text-on-surface antialiased">
      {/* Approved Stitch frame 392d127b — Enterprise Authentication · MFA Verification */}
      <header className="flex items-center justify-between gap-4 border-b border-border-subtle bg-surface-white px-space-lg py-space-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-container text-on-primary">
            <span aria-hidden="true" className="material-symbols-outlined text-[20px]">account_balance</span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="font-headline-sm text-headline-sm font-bold tracking-tight text-on-surface">
              Invoi<span className="text-accent-confirmed">AI</span>
            </span>
            <span className="hidden font-label-sm text-label-sm uppercase tracking-wider text-text-secondary sm:inline">Enterprise</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 font-label-md text-label-md text-text-secondary">
            <span aria-hidden="true" className="material-symbols-outlined text-[18px]">help</span>
            <span className="hidden sm:inline">Help &amp; Support</span>
          </span>
        </div>
      </header>

      <main className="flex flex-1 items-start justify-center p-space-lg">
        <div className="w-full max-w-[520px]">
          <section
            aria-labelledby="mfa-title"
            className="rounded-xl border border-border-subtle bg-surface-white p-space-xl shadow-[0_1px_2px_rgba(16,21,45,0.06)]"
          >
            <div className="mb-space-lg flex items-center gap-2.5 rounded-lg bg-surface-container-low px-3.5 py-2.5">
              <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-primary-container">lock</span>
              <div className="min-w-0">
                <p className="truncate font-title-sm text-title-sm text-on-surface">
                  {needsEnrollment ? "Authenticator enrollment" : "Two-factor verification"}
                </p>
                <p className="truncate font-body-sm text-body-sm text-text-secondary">
                  {needsEnrollment
                    ? "Protect this workstation before your first workspace session."
                    : "Enter the 6-digit code from your authenticator app to continue."}
                </p>
              </div>
            </div>

            <h1 id="mfa-title" className="mb-1 font-headline-md text-headline-md text-on-surface">
              {needsEnrollment ? "Set up an authenticator" : "Verify it’s you"}
            </h1>
            <p className="mb-space-lg font-body-md text-body-md text-text-secondary">
              {needsEnrollment
                ? "Use any authenticator app to protect your workspace account."
                : "Authenticators are enforced by institutional policy for finance roles."}
            </p>

            {loading ? (
              <p role="status" className="font-body-md text-body-md text-text-secondary">Loading security settings…</p>
            ) : null}
            {error ? (
              <p role="alert" className="mb-space-md rounded-lg bg-error-bg px-3.5 py-2.5 font-body-sm text-body-sm text-error-text">
                {error}
              </p>
            ) : null}

            {recoveryCodes ? (
              <div className="flex flex-col gap-space-sm rounded-lg border border-border-subtle bg-surface-container-low p-space-md" role="status">
                <strong className="font-title-sm text-title-sm text-on-surface">Save these recovery codes now</strong>
                <p className="font-body-sm text-body-sm text-text-secondary">
                  Each code works once. This list will not be shown again, and any previous codes have been replaced.
                </p>
                <ol className="grid grid-cols-2 gap-2 font-mono font-body-sm text-body-sm text-on-surface">
                  {recoveryCodes.map((item) => <li key={item}><code>{item}</code></li>)}
                </ol>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => void copyRecoveryCodes()} className={primaryButton}>
                    <span aria-hidden="true" className="material-symbols-outlined text-[18px]">content_copy</span>
                    Copy codes
                  </button>
                  <button type="button" onClick={() => { setRecoveryCodes(null); void continueToWorkspace(); }} className={secondaryButton}>
                    I saved them
                  </button>
                </div>
              </div>
            ) : null}

            {!loading && !recoveryCodes && needsEnrollment && !enrollment ? (
              <div className="flex flex-col gap-space-md">
                {pendingFactors.length > 0 ? (
                  <div className="flex flex-col gap-2 rounded-lg border border-warning-bg bg-warning-bg/40 p-space-md">
                    <strong className="font-title-sm text-title-sm text-on-surface">Setup was started earlier</strong>
                    <p className="font-body-sm text-body-sm text-text-secondary">
                      The QR secret is no longer available. Remove the pending setup to create a new one.
                    </p>
                    {pendingFactors.map((factor) => (
                      <button key={factor.id} type="button" disabled={busy} onClick={() => void removeFactor(factor.id)} className={secondaryButton}>
                        <span aria-hidden="true" className="material-symbols-outlined text-[18px]">delete</span>
                        Remove pending setup
                      </button>
                    ))}
                  </div>
                ) : null}
                <button type="button" disabled={busy || pendingFactors.length > 0} onClick={() => void startEnrollment()} className={primaryButton}>
                  <span aria-hidden="true" className="material-symbols-outlined text-[18px]">key</span>
                  Start setup
                </button>
              </div>
            ) : null}

            {!loading && !recoveryCodes && enrollment ? (
              <div className="flex flex-col gap-space-md">
                <p className="font-body-md text-body-md text-text-secondary">
                  Scan this code with your authenticator app. You can also enter the setup key manually.
                </p>
                {enrollment.qr_code ? (
                  // The setup QR is a data URI returned by the enrollment contract; next/image
                  // cannot optimise an inline data URI and this is a one-time credential image.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    alt="Authenticator setup QR code"
                    width={220}
                    height={220}
                    className="h-auto w-[220px] max-w-full rounded-xl border border-border-subtle bg-white p-2"
                    src={mfaQrImageSource(enrollment.qr_code)}
                  />
                ) : null}
                <div>
                  <label htmlFor="totp-secret" className="mb-1 block font-title-sm text-title-sm text-on-surface">Setup key</label>
                  <input id="totp-secret" type="text" readOnly value={enrollment.secret || ""} autoComplete="off" className={textInput} />
                </div>
                {!challengeId ? (
                  <button type="button" disabled={busy} onClick={() => void startChallenge(enrollment.factor_id)} className={secondaryButton}>
                    <span aria-hidden="true" className="material-symbols-outlined text-[18px]">verified_user</span>
                    Retry verification setup
                  </button>
                ) : null}
                <button type="button" onClick={() => { setEnrollment(null); setError(""); setChallengeId(null); }} className={secondaryButton}>
                  Cancel setup
                </button>
                {challengeId ? <VerificationForm code={code} setCode={setCode} busy={busy} onSubmit={verifyCode} submitLabel="Verify authenticator" /> : null}
              </div>
            ) : null}

            {!loading && !recoveryCodes && !needsEnrollment && !enrollment ? (
              <div className="flex flex-col gap-space-md">
                <div>
                  <p className="mb-2 font-title-sm text-title-sm text-on-surface">Your authenticators</p>
                  <ul className="divide-y divide-border-subtle rounded-lg border border-border-subtle">
                    {verifiedFactors.map((factor) => (
                      <li key={factor.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                        <span className="flex items-center gap-2 font-body-md text-body-md text-on-surface">
                          <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-success-text">check_circle</span>
                          {factor.friendly_name || "Authenticator app"}
                        </span>
                        <button
                          type="button"
                          aria-label={`Remove ${factor.friendly_name || "authenticator"}`}
                          disabled={busy || !stepUpFresh || verifiedFactors.length <= 1}
                          onClick={() => void removeFactor(factor.id)}
                          className="sf-focus flex h-9 w-9 items-center justify-center rounded-lg text-text-secondary hover:bg-surface-container-low disabled:opacity-50"
                        >
                          <span aria-hidden="true" className="material-symbols-outlined text-[18px]">delete</span>
                        </button>
                      </li>
                    ))}
                    {pendingFactors.map((factor) => (
                      <li key={factor.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                        <span className="font-body-md text-body-md text-text-secondary">Pending setup · {factor.friendly_name || "Authenticator app"}</span>
                        <button type="button" disabled={busy} onClick={() => void removeFactor(factor.id)} className="sf-focus rounded-lg px-2 py-1 font-label-sm text-label-sm text-primary-container hover:bg-surface-container-low">
                          Remove pending
                        </button>
                      </li>
                    ))}
                    {verifiedFactors.length === 0 && pendingFactors.length === 0 ? (
                      <li className="px-3.5 py-3 font-body-sm text-body-sm text-text-secondary">No authenticator is enrolled on this account yet.</li>
                    ) : null}
                  </ul>
                </div>

                {beginChallengeForSelectedFactor ? (
                  <div className="flex flex-col gap-3">
                    <button type="button" disabled={busy || !factorId} onClick={() => void startChallenge()} className={primaryButton}>
                      <span aria-hidden="true" className="material-symbols-outlined text-[18px]">verified_user</span>
                      Verify authenticator
                    </button>
                    {recoveryAccess ? (
                      <p role="status" className="font-body-sm text-body-sm text-text-secondary">
                        Recovery access is active for five minutes. Add a replacement authenticator, then verify it.
                      </p>
                    ) : null}
                    <form onSubmit={useRecoveryCode} className="flex flex-col gap-2">
                      <div>
                        <label htmlFor="recovery-code" className="mb-1 block font-title-sm text-title-sm text-on-surface">
                          Lost your authenticator? Use a recovery code
                        </label>
                        <input
                          id="recovery-code"
                          type="text"
                          autoComplete="one-time-code"
                          value={recoveryCode}
                          onChange={(event) => setRecoveryCode(event.target.value)}
                          className={textInput}
                        />
                      </div>
                      <button type="submit" disabled={busy || !recoveryCode.trim()} className={secondaryButton}>
                        <span aria-hidden="true" className="material-symbols-outlined text-[18px]">key</span>
                        Use recovery code
                      </button>
                    </form>
                    {recoveryAccess ? (
                      <button type="button" disabled={busy} onClick={() => void startEnrollment()} className={secondaryButton}>
                        Add replacement authenticator
                      </button>
                    ) : null}
                  </div>
                ) : null}

                {challengeId ? <VerificationForm code={code} setCode={setCode} busy={busy} onSubmit={verifyCode} submitLabel="Continue" /> : null}
                {stepUpFresh ? (
                  <button type="button" disabled={busy} onClick={() => void regenerateCodes()} className={secondaryButton}>
                    <span aria-hidden="true" className="material-symbols-outlined text-[18px]">autorenew</span>
                    Replace recovery codes
                  </button>
                ) : null}
                <p className="font-body-sm text-body-sm text-text-secondary">
                  Sensitive organization changes require a recent authenticator check. That check expires after five minutes.
                </p>
              </div>
            ) : null}

            {!loading && !recoveryCodes && challengeId ? (
              <p className="mt-2.5 font-body-sm text-body-sm text-text-secondary">
                Enter the current code. Pasting from your authenticator is supported.
              </p>
            ) : null}
            {!loading && !recoveryCodes && !needsEnrollment && !challengeId && stepUpFresh ? (
              <button type="button" onClick={() => void continueToWorkspace()} className={`${secondaryButton} mt-3`}>
                <span aria-hidden="true" className="material-symbols-outlined text-[18px]">check</span>
                Continue to workspace
              </button>
            ) : null}
            {!loading && !recoveryCodes && !needsEnrollment && !challengeId && !stepUpFresh && verifiedFactors.length === 0 ? (
              <button type="button" disabled={busy} onClick={() => void startEnrollment()} className={`${primaryButton} mt-3`}>
                Set up authenticator
              </button>
            ) : null}

            {/* Alternative methods are listed so the policy is visible; only TOTP and
                recovery codes exist on the contract, so the rest are stated as unavailable. */}
            <div className="mt-space-lg border-t border-border-subtle pt-space-md">
              <p className="mb-2 font-label-sm text-label-sm uppercase tracking-wider text-text-secondary">Alternative verification methods</p>
              <ul className="flex flex-col gap-1">
                <li className="flex items-center justify-between gap-3 rounded-lg px-3 py-2">
                  <span className="flex items-center gap-2 font-body-md text-body-md text-on-surface">
                    <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-text-secondary">usb</span>
                    Hardware security key (WebAuthn / YubiKey)
                  </span>
                  <span className="font-label-sm text-label-sm text-text-secondary">Not enabled for this workspace</span>
                </li>
                <li className="flex items-center justify-between gap-3 rounded-lg px-3 py-2">
                  <span className="flex items-center gap-2 font-body-md text-body-md text-on-surface">
                    <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-text-secondary">sms</span>
                    SMS code
                  </span>
                  <span className="font-label-sm text-label-sm text-text-secondary">Not enabled for this workspace</span>
                </li>
                <li className="flex items-center justify-between gap-3 rounded-lg px-3 py-2">
                  <span className="flex items-center gap-2 font-body-md text-body-md text-on-surface">
                    <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-text-secondary">key</span>
                    Emergency recovery backup code
                  </span>
                  <span className="font-label-sm text-label-sm text-text-secondary">{beginChallengeForSelectedFactor ? "Available below" : "Shown during enrollment"}</span>
                </li>
              </ul>
            </div>
          </section>

          <p className="mt-space-md text-center font-body-sm text-body-sm text-text-secondary">
            Enforced by institutional policy for finance roles · TLS 1.3 encrypted
          </p>
        </div>
      </main>
    </div>
  );
}

export default function MfaPage() {
  return (
    <Suspense fallback={<p role="status">Loading security settings…</p>}>
      <MfaPageContent />
    </Suspense>
  );
}

function VerificationForm({
  code,
  setCode,
  busy,
  onSubmit,
  submitLabel,
}: {
  code: string;
  setCode: (value: string) => void;
  busy: boolean;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  submitLabel: string;
}) {
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-space-md">
      <div className="flex flex-col gap-1">
        <label htmlFor="authenticator-code" className="font-title-sm text-title-sm text-on-surface">
          Six-digit authenticator code
        </label>
        {/* 16px keeps iOS Safari from zooming the page on focus; the mono digits are
            spaced so a six-digit code stays legible inside the 44px field on a phone. */}
        <input
          id="authenticator-code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
          required
          minLength={6}
          maxLength={6}
          className={`${textInput} font-mono text-[16px] leading-[20px] tracking-[0.3em]`}
        />
      </div>
      <button type="submit" className={primaryButton} disabled={busy || code.length !== 6}>
        {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <ShieldCheck size={16} aria-hidden="true" />}
        {submitLabel}
      </button>
    </form>
  );
}
