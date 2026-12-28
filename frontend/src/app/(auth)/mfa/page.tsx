"use client";
// MFA — /mfa
//
// Approved boards (Premium Screen Review p.4–6, corrected boards-v2):
//   AUTH-06 Set up authenticator
//   AUTH-07 Save recovery codes
//   AUTH-08 Two-step verification
//   AUTH-09 Recover access
// Behaviour is unchanged: the real TOTP challenge, AAL2 enforcement,
// enrollment, the recovery-code acknowledgement hold and the step-up window.

import "@/app/stitch-features.css";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { authApi, type MfaFactor } from "@/api/auth";
import { consumePostLoginPath, getErrorMessage } from "@/api/client";
import { useAppStore } from "@/store/useAppStore";
import { workspacesApi } from "@/api/workspaces";
import { mfaQrImageSource } from "@/lib/mfa-qr";
import { Button, TextField } from "@/components/v3";
import { AuthBoardHeading, AuthBoardLayout } from "@/components/auth/AuthBoardLayout";

type Enrollment = {
  factor_id: string;
  friendly_name: string;
  qr_code: string | null;
  secret: string | null;
  uri: string | null;
};

const primaryButton = "au-btn--primary";
const secondaryButton = "au-btn--secondary";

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
  const [recoveryForm, setRecoveryForm] = useState(false);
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
      .then(async (result) => {
        if (!active) return;
        setFactors(result.factors);
        setStepUpFresh(result.step_up_fresh);
        const verified = result.factors.find((factor) => factor.status === "verified" && factor.type === "totp");
        setFactorId(verified?.id || "");
        /* AUTH-08 draws the code field and the Verify action on arrival, so the
           challenge is requested as soon as a verified authenticator is known.
           The six-digit code is still the only thing that completes it. */
        if (verified && new URLSearchParams(window.location.search).get("mode") !== "enroll") {
          try {
            const challenge = await authApi.mfaChallenge(verified.id);
            if (active) setChallengeId(challenge.challenge_id);
          } catch {
            /* The Verify action retries the challenge; nothing is disclosed here. */
          }
        }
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
        // The challenge is settled: continue to the screen the visitor came
        // from, or to their workspace / onboarding when there is none. The
        // approved AUTH-08 board draws no continue control of its own.
        await continueToWorkspace();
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
      setRecoveryForm(false);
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
      const safeMfaReturn = mfaReturn && mfaReturn.startsWith("/") && !mfaReturn.startsWith("//") && !mfaReturn.startsWith("/mfa")
        ? mfaReturn
        : null;
      // A visitor who arrived from sign-in (an invitation link, a session that
      // timed out) keeps that destination across the challenge too.
      const next = safeMfaReturn || consumePostLoginPath() || (selected ? "/dashboard" : "/onboarding");
      router.replace(next);
    } catch (reason) {
      setError(getErrorMessage(reason, "Authenticator verified, but we could not load your workspace."));
    } finally {
      setBusy(false);
    }
  }

  const [acknowledged, setAcknowledged] = useState(false);
  const [revealSetup, setRevealSetup] = useState(false);

  function downloadCodes() {
    if (!recoveryCodes) return;
    const blob = new Blob([recoveryCodes.join("\n") + "\n"], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "invoiai-recovery-codes.txt";
    link.click();
    URL.revokeObjectURL(url);
  }

  const linkButton = { background: "none", border: 0, padding: 0, cursor: "pointer" } as const;

  // ── AUTH-07 … Save recovery codes ─────────────────────────────────────────
  if (recoveryCodes) {
    return (
      <AuthBoardLayout>
        <AuthBoardHeading title="Save recovery codes" lede="Secure access to your InvoiAI workspace." />

        <div className="au-form-body">
          {error ? (
            <p className="au-notice" data-tone="error" role="alert" style={{ marginTop: 0, marginBottom: 14 }}>
              <span>{error}</span>
            </p>
          ) : null}

          <div className="au-notice au-notice--tall" data-tone="warning">
            <span className="au-notice-icon" aria-hidden="true">
              <span className="sk-i sk-i-18">warning</span>
            </span>
            <span className="au-notice-copy">
              <strong>Keep recovery codes private</strong>
              <span>Store them somewhere safe before continuing.</span>
            </span>
          </div>

          <div className="v3-field" style={{ marginTop: 14 }}>
            <span className="v3-label">Recovery codes</span>
            <div className="au-codes">
              <ol className="au-code-grid">
                {recoveryCodes.map((item) => (
                  <li key={item}>
                    <code>{item}</code>
                  </li>
                ))}
              </ol>
            </div>
          </div>

          <div className="v3-field" style={{ marginTop: 14 }}>
            <span className="v3-label">I saved my codes</span>
            <label className="au-check-row" htmlFor="recovery-ack">
              <input
                id="recovery-ack"
                type="checkbox"
                checked={acknowledged}
                onChange={(event) => setAcknowledged(event.target.checked)}
              />
              <span>I saved my recovery codes</span>
            </label>
          </div>

          <div className="au-actions">
            <Button
              type="button"
              disabled={busy || !acknowledged}
              onClick={() => {
                setRecoveryCodes(null);
                setAcknowledged(false);
                void continueToWorkspace();
              }}
              className={primaryButton}
            >
              {busy ? "Continuing…" : "Continue"}
            </Button>
            <Button type="button" variant="secondary" onClick={downloadCodes} className={secondaryButton}>
              Download codes
            </Button>
          </div>
        </div>
      </AuthBoardLayout>
    );
  }

  // ── AUTH-09 … Recover access ──────────────────────────────────────────────
  if (recoveryForm) {
    return (
      <AuthBoardLayout>
        <AuthBoardHeading title="Recover access" lede="Secure access to your InvoiAI workspace." />

        <form onSubmit={useRecoveryCode} className="au-form-body">
          {error ? (
            <p className="au-notice" data-tone="error" role="alert" style={{ marginTop: 0, marginBottom: 14 }}>
              <span>{error}</span>
            </p>
          ) : null}

          <div className="v3-field">
            <TextField
              id="recovery-code"
              label="Recovery code"
              type="text"
              autoComplete="one-time-code"
              placeholder="Enter one unused code"
              value={recoveryCode}
              onChange={(event) => setRecoveryCode(event.target.value)}
            />
          </div>

          <div className="au-actions">
            <Button type="submit" busy={busy} disabled={!recoveryCode.trim()} className={primaryButton}>
              {busy ? "Verifying…" : "Verify recovery code"}
            </Button>
          </div>

          <div className="au-link-stack">
            <button
              type="button"
              className="au-link"
              style={linkButton}
              onClick={() => {
                setRecoveryForm(false);
                setError("");
              }}
            >
              Back to authenticator
            </button>
          </div>

          {recoveryAccess ? (
            <>
              <p className="v3-hint" style={{ marginTop: 20 }}>
                Recovery access lasts five minutes. Add a replacement authenticator, then verify it.
              </p>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => void startEnrollment()} className={secondaryButton}>
                Add replacement authenticator
              </Button>
            </>
          ) : null}
        </form>
      </AuthBoardLayout>
    );
  }

  // ── AUTH-06 … Set up authenticator ────────────────────────────────────────
  if (!loading && needsEnrollment) {
    return (
      <AuthBoardLayout>
        <AuthBoardHeading title="Set up authenticator" lede="Secure access to your InvoiAI workspace." />

        <form
          onSubmit={(event) => {
            if (!enrollment || !challengeId) return;
            void verifyCode(event);
          }}
          className="au-form-body"
        >
          {error ? (
            <p className="au-notice" data-tone="error" role="alert" style={{ marginTop: 0, marginBottom: 14 }}>
              <span>{error}</span>
            </p>
          ) : null}

          <div className="au-notice au-notice--banner" data-tone="info">
            <span className="au-notice-icon" aria-hidden="true">
              <span className="sk-i">description</span>
            </span>
            <span className="au-notice-copy">
              <strong>Scan the QR in your authenticator</strong>
              <span>Server-issued setup details</span>
            </span>
          </div>

          {enrollment && revealSetup && enrollment.qr_code ? (
            // The setup QR is a data URI returned by the enrollment contract;
            // next/image cannot optimise an inline data URI and this is a
            // one-time setup image. eslint-disable-next-line @next/next/no-img-element
            // eslint-disable-next-line @next/next/no-img-element
            <img
              alt="Authenticator setup QR code"
              width={200}
              height={200}
              className="au-setup-qr"
              src={mfaQrImageSource(enrollment.qr_code)}
            />
          ) : null}

          <div className="v3-field" style={{ marginTop: 14 }}>
            <label htmlFor="totp-secret" className="v3-label">
              Setup key
            </label>
            {enrollment ? (
              <div className="au-secret-wrap">
                <input
                  id="totp-secret"
                  type="text"
                  readOnly
                  value={revealSetup ? enrollment.secret || "" : ""}
                  placeholder="Reveal only on request"
                  autoComplete="off"
                  className="v3-input"
                />
                <button type="button" className="au-input-action" onClick={() => setRevealSetup((current) => !current)}>
                  {revealSetup ? "Hide" : "Reveal"}
                </button>
              </div>
            ) : (
              <input id="totp-secret" type="text" readOnly value="" placeholder="Reveal only on request" className="v3-input" />
            )}
          </div>

          <div className="v3-field" style={{ marginTop: 14 }}>
            <label htmlFor="authenticator-code" className="v3-label">
              6-digit app code
            </label>
            <OtpCells
              id="authenticator-code"
              value={code}
              onChange={(next) => setCode(next)}
              disabled={busy || !enrollment}
              invalid={Boolean(error)}
            />
          </div>

          <div className="au-actions">
            {enrollment ? (
              <Button type="submit" busy={busy} disabled={code.length !== 6 || !challengeId} className={primaryButton}>
                {busy ? "Verifying…" : "Verify and enable"}
              </Button>
            ) : (
              <Button type="button" busy={busy} onClick={() => void startEnrollment()} className={primaryButton}>
                {busy ? "Preparing setup…" : "Start setup"}
              </Button>
            )}
            <div className="au-link-stack" style={{ marginTop: 20 }}>
              <button
                type="button"
                className="au-link"
                style={linkButton}
                onClick={() => {
                  setEnrollment(null);
                  setError("");
                  setChallengeId(null);
                  router.replace("/login");
                }}
              >
                Set up later
              </button>
            </div>
          </div>

          {pendingFactors.length > 0 && !enrollment ? (
            <div className="au-callout" data-tone="warning" style={{ marginTop: 18 }}>
              <div className="au-callout-head">
                <span className="au-callout-icon" aria-hidden="true">
                  <span className="sk-i sk-i-18">description</span>
                </span>
                <strong>Setup was started earlier</strong>
              </div>
              <p className="au-callout-body">
                The QR secret is no longer available. Remove the pending setup to create a new one.
              </p>
            </div>
          ) : null}
          {pendingFactors.map((factor) => (
            <Button key={factor.id} type="button" variant="secondary" disabled={busy} onClick={() => void removeFactor(factor.id)} className={secondaryButton}>
              Remove pending setup
            </Button>
          ))}
        </form>
      </AuthBoardLayout>
    );
  }

  // ── AUTH-08 … Two-step verification ───────────────────────────────────────
  return (
    <AuthBoardLayout>
      <AuthBoardHeading title="Two-step verification" lede="Secure access to your InvoiAI workspace." />

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!challengeId) {
            void startChallenge();
            return;
          }
          void verifyCode(event);
        }}
        className="au-form-body"
      >
        {error ? (
          <p className="au-notice" data-tone="error" role="alert" style={{ marginTop: 0, marginBottom: 14 }}>
            <span>{error}</span>
          </p>
        ) : null}

        <div className="v3-field">
          <label htmlFor="authenticator-code" className="v3-label">
            Authenticator code
          </label>
          <OtpCells
            id="authenticator-code"
            value={code}
            onChange={(next) => setCode(next)}
            disabled={busy}
            invalid={Boolean(error)}
          />
        </div>

        {/* The board draws the device-trust field and states the contract limit
            itself: it is not offered unless a policy supports it. */}
        <div className="v3-field" style={{ marginTop: 14 }}>
          <label htmlFor="trust-device" className="v3-label">
            Trust device
          </label>
          <input
            id="trust-device"
            type="text"
            readOnly
            value="If supported by policy"
            aria-describedby="trust-device-note"
            className="v3-input au-trust"
            disabled
          />
          <span id="trust-device-note" className="au-sr">
            Not offered for this workspace.
          </span>
        </div>

        <div className="au-actions">
          <Button type="submit" busy={busy} disabled={challengeId ? code.length !== 6 : false} className={primaryButton}>
            {busy ? "Verifying…" : "Verify"}
          </Button>
        </div>

        <div className="au-link-stack">
          <button
            type="button"
            className="au-link"
            style={linkButton}
            onClick={() => {
              setRecoveryForm(true);
              setError("");
            }}
          >
            Use recovery code
          </button>
          <button type="button" className="au-link-quiet" style={linkButton} onClick={() => router.replace("/login")}>
            Cancel
          </button>
        </div>

        {recoveryAccess ? (
          <p className="v3-hint" role="status" style={{ marginTop: 20 }}>
            Recovery access is active for five minutes. Add a replacement authenticator, then verify it.
          </p>
        ) : null}
        {stepUpFresh && verifiedFactors.length > 0 ? (
          <div style={{ marginTop: 22 }}>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => void regenerateCodes()} className={secondaryButton}>
              Replace recovery codes
            </Button>
          </div>
        ) : null}
        {pendingFactors.length > 0 ? (
          <div style={{ marginTop: 14 }}>
            {pendingFactors.map((factor) => (
              <Button key={factor.id} type="button" variant="secondary" disabled={busy} onClick={() => void removeFactor(factor.id)} className={secondaryButton}>
                Remove pending setup
              </Button>
            ))}
          </div>
        ) : null}
      </form>
    </AuthBoardLayout>
  );
}

/** Six single-digit cells inside the approved full-width code field. */
function OtpCells({
  id,
  value,
  onChange,
  disabled,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const digits = Array.from({ length: 6 }, (_, index) => value[index] ?? "");
  return (
    <div className="au-otp" role="group" aria-label="Six-digit code" data-invalid={invalid ? "true" : undefined}>
      {digits.map((digit, index) => (
        <input
          key={index}
          id={index === 0 ? id : `${id}-${index}`}
          value={digit}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={index === 0 ? "one-time-code" : "off"}
          aria-label={`Digit ${index + 1} of 6`}
          placeholder="–"
          disabled={disabled}
          onChange={(event) => {
            const typed = event.target.value.replace(/\D/g, "");
            const next = digits.slice();
            if (typed.length > 1) {
              // A pasted or autofilled code spreads across the cells from this
              // one onward instead of being truncated to its last digit.
              for (let i = 0; i < typed.length && index + i < 6; i += 1) next[index + i] = typed[i];
            } else {
              next[index] = typed;
            }
            onChange(next.join("").replace(/\D/g, "").slice(0, 6));
          }}
        />
      ))}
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
