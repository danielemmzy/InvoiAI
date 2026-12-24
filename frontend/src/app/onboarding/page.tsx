"use client";
// Company onboarding — /onboarding
//
// V3 approved boards ONB-02 … ONB-07 (approved premium screen review pp. 8–10).
//
// Scope note, recorded rather than papered over: the approved numbered sequence
// is seven boards, but the authoritative contract in `backend/app/schemas/
// onboarding.py` caps the resumable draft at `step <= 6` and `OnboardingComplete`
// carries exactly ten fields. ONB-01 ("Tell us how you work": role, company
// count, create-or-join) and the trailing fields on ONB-02…ONB-05 (trading name,
// annual revenue, purchase-order habit, provider company, per-invite role) have
// no backend field, so they are not collected here — a role answer must never
// become a permission. The six implemented steps map to ONB-02 … ONB-07.
//
// Behaviour is the existing contract: one draft read, a debounced draft write,
// and one POST /onboarding/complete. Nothing is invented.

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, Loader2 } from "lucide-react";
import { authApi } from "@/api/auth";
import { onboardingApi, workspacesApi, type OnboardingData } from "@/api/workspaces";
import { countUniqueInviteSeats } from "@/lib/invitePreview";
import { useWorkspaces } from "@/hooks/useWorkspaces";
import { useAppStore } from "@/store/useAppStore";
import type { CompanySize } from "@/types/workspace";
import { AuthBanner, AuthSplitLayout } from "@/components/auth/AuthStitchLayout";
import styles from "./workspace.module.css";

const TOTAL_STEPS = 6;
const COUNTRIES: [string, string][] = [
  ["GB", "United Kingdom"], ["US", "United States"], ["NG", "Nigeria"],
  ["IE", "Ireland"], ["CA", "Canada"], ["AU", "Australia"], ["GH", "Ghana"],
  ["KE", "Kenya"], ["ZA", "South Africa"], ["AE", "United Arab Emirates"], ["SA", "Saudi Arabia"],
  ["DE", "Germany"], ["FR", "France"], ["NL", "Netherlands"],
];
const CURRENCIES = ["GBP", "USD", "NGN", "EUR", "CAD", "AUD", "GHS", "KES", "ZAR", "AED", "SAR"];
const COUNTRY_CURRENCY: Record<string, string> = {
  GB: "GBP", US: "USD", NG: "NGN", IE: "EUR", DE: "EUR", FR: "EUR", NL: "EUR",
  CA: "CAD", AU: "AUD", GH: "GHS", KE: "KES", ZA: "ZAR", AE: "AED", SA: "SAR",
};
const DEFAULT_DATA: OnboardingData = {
  name: "", country: "GB", currency: "GBP", business_type: "registered_company", industry: "consulting",
  company_size: "2-10", monthly_invoice_volume: "11-25", accounting_software: "not_sure",
  invite_emails: [], approver_email: "",
};
const SIZE_CHOICES: { value: CompanySize; label: string }[] = [
  { value: "1", label: "Just me" }, { value: "2-10", label: "2–10" }, { value: "11-50", label: "11–50" },
  { value: "51-200", label: "51–200" }, { value: "201-500", label: "201–500" }, { value: "500+", label: "500+" },
];
const BUSINESS_TYPES: [string, string][] = [
  ["registered_company", "Limited company"], ["sole_trader", "Sole trader"],
  ["partnership", "Partnership"], ["not_registered", "Not registered yet"],
];
const INDUSTRIES: [string, string][] = [
  ["consulting", "Consulting"], ["professional_services", "Professional services"], ["agency", "Agency"],
  ["technology", "Technology"], ["construction", "Construction"], ["healthcare", "Healthcare"], ["other", "Other"],
];
const VOLUMES: [string, string][] = [
  ["1-10", "1–10"], ["11-25", "11–25"], ["26-100", "26–100"], ["101-500", "101–500"], ["500+", "More than 500"],
];
const ACCOUNTING: [string, string][] = [
  ["xero", "Xero"], ["quickbooks", "QuickBooks Online"], ["sage", "Sage Accounting"],
  ["none", "No accounting software"], ["not_sure", "Not sure yet"],
];
// Titles come from the approved boards.
const TITLES = [
  "Your first company",
  "Business size and activity",
  "Connect accounting software",
  "Who will work with you?",
  "Secure your company",
  "Review and create company",
];

/** A real radio group styled as the approved choice chips. */
function ChoiceGroup({
  legend,
  name,
  value,
  options,
  onChange,
}: {
  legend: string;
  name: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
}) {
  return (
    <fieldset className={styles.choices}>
      <legend>{legend}</legend>
      {options.map(([option, label]) => (
        <label key={option} className={styles.choice}>
          <input
            type="radio"
            name={name}
            value={option}
            checked={value === option}
            onChange={() => onChange(option)}
          />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

export default function WorkspacePage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: workspaces, isLoading: workspacesLoading, isError } = useWorkspaces();
  const setActiveWorkspace = useAppStore((state) => state.setActiveWorkspace);
  const ownerEmail = useAppStore((state) => state.user?.email ?? "");
  const [data, setData] = useState<OnboardingData>(DEFAULT_DATA);
  const [step, setStep] = useState(1);
  const [loaded, setLoaded] = useState(false);
  const [draftLoadFailed, setDraftLoadFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [inviteText, setInviteText] = useState("");
  const [mfaRead, setMfaRead] = useState<"idle" | "loading" | "ok" | "failed">("idle");
  const [authenticator, setAuthenticator] = useState<"enrolled" | "none" | "unknown">("unknown");
  const [mfaAttempt, setMfaAttempt] = useState(0);
  // Synchronous submission fence — React state is not a lock.
  const completionInFlight = useRef(false);
  const [completionUnresolved, setCompletionUnresolved] = useState(false);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());

  const persistDraft = useCallback((targetStep: number, answers: OnboardingData) => {
    const operation = saveQueue.current.catch(() => undefined).then(() => onboardingApi.saveDraft(targetStep, answers));
    saveQueue.current = operation.catch(() => undefined);
    return operation;
  }, []);

  useEffect(() => {
    let active = true;
    onboardingApi.getDraft().then((draft) => {
      if (!active) return;
      const restored = { ...DEFAULT_DATA, ...draft.data } as OnboardingData;
      setData(restored);
      setStep(Math.min(TOTAL_STEPS, Math.max(1, draft.step || 1)));
      setInviteText((restored.invite_emails || []).join(", "));
      setLoaded(true);
    }).catch(() => {
      if (active) { setError("We couldn't load your saved setup. Try again."); setDraftLoadFailed(true); }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!loaded) return;
    const timer = window.setTimeout(() => {
      setSaving(true);
      persistDraft(step, data).catch(() => setError("Your latest changes could not be saved. Check your connection and try again."))
        .finally(() => setSaving(false));
    }, 500);
    return () => window.clearTimeout(timer);
  }, [data, step, loaded, persistDraft]);

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("create");
    if (!workspacesLoading && workspaces?.length && !requested) window.location.replace("/dashboard");
  }, [workspacesLoading, workspaces]);

  // ONB-06 reads the real authenticator state. Enrolment is taken only from this
  // answer, and a failed read settles on a retryable failure — never an endless
  // "Checking…". `GET /auth/mfa/factors` carries no recovery-code acknowledgement,
  // so the recovery row states what is known (unconfirmed) rather than claiming
  // that codes were saved just because a TOTP factor is verified.
  useEffect(() => {
    if (step !== 5) return;
    let active = true;
    setMfaRead("loading");
    authApi.mfaFactors()
      .then((result) => {
        if (!active) return;
        const verified = result.factors.some((factor) => factor.status === "verified" && factor.type === "totp");
        setAuthenticator(verified ? "enrolled" : "none");
        setMfaRead("ok");
      })
      .catch(() => { if (active) { setAuthenticator("unknown"); setMfaRead("failed"); } });
    return () => { active = false; };
  }, [step, mfaAttempt]);

  function update<K extends keyof OnboardingData>(key: K, value: OnboardingData[K]) {
    setData((current) => ({ ...current, [key]: value }));
    setError("");
  }

  const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

  function emailProblem(answers: OnboardingData) {
    if (answers.invite_emails.length > 10 || answers.invite_emails.some((email) => !EMAIL.test(email))) {
      return "Check teammate email addresses (up to 10).";
    }
    if (answers.approver_email && !EMAIL.test(answers.approver_email)) return "Enter a valid approver email address.";
    return "";
  }

  function validStep() {
    if (step === 1 && (data.name.trim().length < 2 || !data.country || !data.currency)) return "Enter your company name, country, and currency.";
    if (step === 1 && !data.business_type) return "Choose a company type.";
    if (step === 1 && !data.industry) return "Choose an industry.";
    if (step === 4) return emailProblem(data);
    return "";
  }

  /**
   * The whole payload is checked before anything is sent, against the field set
   * `OnboardingComplete` actually requires. Previously the final submit was only
   * validated by whichever step happened to be open, so an incomplete answer set
   * could reach the server.
   */
  function validateAll(answers: OnboardingData) {
    const name = answers.name.trim();
    if (name.length < 2 || name.length > 120) return "Enter your company name (2–120 characters).";
    if (!/^[A-Z]{2}$/.test(answers.country)) return "Choose a country.";
    if (!/^[A-Z]{3}$/.test(answers.currency)) return "Choose a base currency.";
    if (!BUSINESS_TYPES.some(([value]) => value === answers.business_type)) return "Choose a company type.";
    if (!INDUSTRIES.some(([value]) => value === answers.industry)) return "Choose an industry.";
    if (!SIZE_CHOICES.some((choice) => choice.value === answers.company_size)) return "Choose your team size.";
    if (!VOLUMES.some(([value]) => value === answers.monthly_invoice_volume)) return "Choose your monthly supplier-bill volume.";
    if (!ACCOUNTING.some(([value]) => value === answers.accounting_software)) return "Choose your accounting software.";
    return emailProblem(answers);
  }

  async function next() {
    if (saving || submitting || completionInFlight.current) return;
    const message = validStep();
    if (message) { setError(message); return; }
    const nextStep = Math.min(TOTAL_STEPS, step + 1);
    const snapshot: OnboardingData = { ...data, invite_emails: [...data.invite_emails] };
    setSaving(true);
    try { await persistDraft(nextStep, snapshot); setStep(nextStep); setError(""); }
    catch { setError("We couldn't save this step. Please try again."); }
    finally { setSaving(false); }
  }

  /**
   * Reconciles an ambiguous completion against the authoritative company list.
   * Returns the created company when the server really did create one, or null
   * when the outcome is still unknown.
   */
  async function reconcileCompletion() {
    try {
      const list = await workspacesApi.list();
      return list.length > 0 ? list[0] : null;
    } catch {
      return null;
    }
  }

  function landOn(workspace: Awaited<ReturnType<typeof onboardingApi.complete>>) {
    queryClient.clear();
    setActiveWorkspace(workspace);
    router.replace("/dashboard");
  }

  async function finish() {
    // A synchronous fence: React state updates are not a lock, so a rapid
    // second click would otherwise post a second company.
    if (completionInFlight.current) return;
    const message = validateAll(data);
    if (message) { setError(message); return; }

    completionInFlight.current = true;
    setSubmitting(true);
    setError("");
    setCompletionUnresolved(false);

    // Immutable snapshot — the payload cannot shift while the request is in flight.
    const payload: OnboardingData = { ...data, invite_emails: [...data.invite_emails] };

    let draftSaved = true;
    try { await persistDraft(TOTAL_STEPS, payload); }
    catch { draftSaved = false; }

    try {
      const workspace = await onboardingApi.complete(payload);
      landOn(workspace);
      return;
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      // A settled 4xx refusal (other than a timeout) means nothing was created.
      const definitive = status !== undefined && status >= 400 && status < 500 && status !== 408;

      if (!definitive) {
        // The company may already exist. Never re-post blindly — reconcile.
        const reconciled = await reconcileCompletion();
        if (reconciled) { landOn(reconciled); return; }
        setCompletionUnresolved(true);
        setError(
          "We couldn't confirm whether your company was created. Check again before trying to create it — "
          + "creating it twice would make a duplicate.",
        );
        return;
      }

      setError(
        draftSaved
          ? "Workspace setup was refused. Your answers are saved, so you can correct them and try again."
          : "Workspace setup was refused, and your answers could not be saved either. Check your connection and try again.",
      );
    } finally {
      completionInFlight.current = false;
      setSubmitting(false);
    }
  }

  /** Re-checks an unresolved completion instead of submitting it again. */
  async function recheckCompletion() {
    if (completionInFlight.current) return;
    completionInFlight.current = true;
    setSubmitting(true);
    const reconciled = await reconcileCompletion();
    completionInFlight.current = false;
    setSubmitting(false);
    if (reconciled) { landOn(reconciled); return; }
    setError("Still no company on this account. You can try creating it again.");
    setCompletionUnresolved(false);
  }

  const shell = (body: React.ReactNode) => (
    <AuthSplitLayout
      headline="Your finances. Under control."
      subline="One workspace. One clear workflow."
      features={["Invoice", "Evidence reviewed", "Evidence before decisions"]}
      statusTitle="Workspace setup"
      statusLine="InvoiAI"
    >
      {body}
    </AuthSplitLayout>
  );

  if (loading || workspacesLoading) {
    return shell(
      <div className={styles.saved} role="status">
        <Loader2 size={16} className={styles.spin} /> Preparing your setup…
      </div>,
    );
  }
  if (draftLoadFailed) {
    return shell(
      <>
        <h1 className="sfa-form-heading">We couldn&apos;t load your saved setup.</h1>
        <p className="sfa-form-lede">Your answers are still on your account. Refresh and try again.</p>
        <button className="sfa-submit" onClick={() => window.location.reload()}>Try again</button>
      </>,
    );
  }
  if (isError) {
    return shell(
      <>
        <h1 className="sfa-form-heading">We couldn&apos;t load your workspace.</h1>
        <p className="sfa-form-lede">Your saved setup is safe. Refresh and try again.</p>
        <button className="sfa-submit" onClick={() => window.location.reload()}>Try again</button>
      </>,
    );
  }

  const select = (value: string, options: [string, string][], onChange: (value: string) => void, id: string) => (
    <select id={id} className="sfa-input" value={value} onChange={(event) => onChange(event.target.value)}>
      {options.map(([option, label]) => <option key={option} value={option}>{label}</option>)}
    </select>
  );

  const percent = Math.round((step / TOTAL_STEPS) * 100);

  return shell(
    <>
      <div className={styles.progressHead}>
        <span>STEP {step} OF {TOTAL_STEPS}</span>
        <span>{percent}%</span>
      </div>
      <div className={styles.progressTrack}>
        <i
          className={styles.progressFill}
          style={{ width: `${percent}%` }}
          role="progressbar"
          aria-label="Onboarding progress"
          aria-valuemin={0}
          aria-valuemax={TOTAL_STEPS}
          aria-valuenow={step}
        />
      </div>

      <header className="sfa-form-header">
        <h1 className="sfa-form-heading">{TITLES[step - 1]}</h1>
        <p className="sfa-form-lede">Complete your workspace setup.</p>
      </header>

      {/* ONB-02 — Your first company */}
      {step === 1 && (
        <div className="sfa-form">
          <div className="sfa-field">
            <label htmlFor="onb-name" className="sfa-label">Legal company name</label>
            <input id="onb-name" className="sfa-input" autoFocus value={data.name} maxLength={120}
              onChange={(e) => update("name", e.target.value)} placeholder="Cedarline Consulting Ltd" />
          </div>
          <div className="sfa-field">
            <label htmlFor="onb-country" className="sfa-label">Country</label>
            {select(data.country, COUNTRIES, (country) => setData((current) => ({ ...current, country, currency: COUNTRY_CURRENCY[country] || current.currency })), "onb-country")}
          </div>
          <div className="sfa-field">
            <label htmlFor="onb-currency" className="sfa-label">Base currency</label>
            {select(data.currency, CURRENCIES.map((c) => [c, c] as [string, string]), (currency) => update("currency", currency), "onb-currency")}
          </div>
          <ChoiceGroup legend="Company type" name="onb-type" value={data.business_type} options={BUSINESS_TYPES}
            onChange={(v) => update("business_type", v as OnboardingData["business_type"])} />
          <div className="sfa-field">
            <label htmlFor="onb-industry" className="sfa-label">Industry</label>
            {select(data.industry, INDUSTRIES, (v) => update("industry", v), "onb-industry")}
          </div>
          <p className="sfa-field-hint">Your country suggests a base currency. Invoices always keep their original currency.</p>
        </div>
      )}

      {/* ONB-03 — Business size and activity */}
      {step === 2 && (
        <div className="sfa-form">
          <ChoiceGroup legend="Employees" name="onb-size" value={data.company_size}
            options={SIZE_CHOICES.map((x) => [x.value, x.label] as [string, string])}
            onChange={(v) => update("company_size", v as CompanySize)} />
          <ChoiceGroup legend="Monthly supplier bills" name="onb-volume" value={data.monthly_invoice_volume}
            options={VOLUMES}
            onChange={(v) => update("monthly_invoice_volume", v as OnboardingData["monthly_invoice_volume"])} />
          <p className="sfa-field-hint">These only shape your default views. Nothing here limits what you can process.</p>
        </div>
      )}

      {/* ONB-04 — Connect accounting software */}
      {step === 3 && (
        <div className="sfa-form">
          <ChoiceGroup legend="Accounting software" name="onb-accounting" value={data.accounting_software}
            options={ACCOUNTING}
            onChange={(v) => update("accounting_software", v as OnboardingData["accounting_software"])} />
          {(data.accounting_software === "none" || data.accounting_software === "not_sure") && (
            <p className="sfa-field-hint">That&apos;s fine. You can use manual accounts payable and connect software later.</p>
          )}
          {data.accounting_software === "sage" && (
            <p className="sfa-field-hint">We&apos;ll verify your Sage product and edition during connection setup before enabling sync.</p>
          )}
        </div>
      )}

      {/* ONB-05 — Who will work with you? */}
      {step === 4 && (
        <div className="sfa-form">
          <div className="sfa-field">
            <label htmlFor="onb-invites" className="sfa-label">
              Invite email <span className="sfa-label-note">Optional</span>
            </label>
            <textarea id="onb-invites" className="sfa-input" rows={3} value={inviteText}
              onChange={(e) => {
                setInviteText(e.target.value);
                update("invite_emails", e.target.value.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean).slice(0, 10));
              }}
              placeholder="Add email addresses separated by commas" />
          </div>
          <div className="sfa-field">
            <label htmlFor="onb-approver" className="sfa-label">
              Who should approve invoices? <span className="sfa-label-note">Optional</span>
            </label>
            <input id="onb-approver" type="email" className="sfa-input" value={data.approver_email}
              onChange={(e) => update("approver_email", e.target.value)} placeholder="approver@company.com" />
          </div>
          <p className="sfa-field-hint">
            {countUniqueInviteSeats(ownerEmail, data.invite_emails, data.approver_email)} seat(s) would be used, including you.
            No invitations are sent during setup — you can invite people later.
          </p>
        </div>
      )}

      {/* ONB-06 — Secure your company */}
      {step === 5 && (
        <div className="sfa-form">
          <div className={styles.statusRow}>
            <strong>Authenticator status</strong>
            <span className={styles.statusValue} data-anchor="authenticator-status">
              {mfaRead === "ok"
                ? (authenticator === "enrolled" ? "Enrolled" : "Not enrolled")
                : mfaRead === "failed"
                  ? "Couldn't check"
                  : "Checking…"}
            </span>
          </div>
          <div className={styles.statusRow}>
            <strong>Recovery status</strong>
            <span className={styles.statusValue} data-anchor="recovery-status">
              Unconfirmed
            </span>
          </div>
          {mfaRead === "failed" ? (
            <p className="sfa-field-error" role="alert">
              We couldn&apos;t read your security settings. This is not a confirmation that two-step verification is off.
            </p>
          ) : null}
          <a className="sfa-submit" href="/mfa?mode=enroll" style={{ textDecoration: "none" }}>
            {mfaRead === "ok" && authenticator === "enrolled" ? "Manage authenticator" : "Set up authenticator"}
          </a>
          {mfaRead === "failed" ? (
            <button type="button" className={styles.quiet} onClick={() => setMfaAttempt((n) => n + 1)}>
              Check again
            </button>
          ) : null}
          <p className="sfa-field-hint">
            Two-step verification protects financial actions. Recovery codes are shown once when you set up an
            authenticator, and InvoiAI does not record whether you have stored them — so this screen reports them as
            unconfirmed. You can re-issue them from your security settings.
          </p>
        </div>
      )}

      {/* ONB-07 — Review and create company */}
      {step === 6 && (
        <div className="sfa-form">
          <div className={styles.statusRow}>
            <strong>Company and currency</strong>
            <span className={styles.statusValue}>{data.name || "Company name"} · {data.country} · {data.currency}</span>
          </div>
          <div className={styles.statusRow}>
            <strong>Profile</strong>
            <span className={styles.statusValue}>
              {data.business_type.replaceAll("_", " ")} · {data.company_size} employees · {data.monthly_invoice_volume} bills
            </span>
          </div>
          <div className={styles.statusRow}>
            <strong>Connection and invitations</strong>
            <span className={styles.statusValue}>
              {data.accounting_software === "none" ? "Manual workflow" : data.accounting_software.replaceAll("_", " ")} · {data.invite_emails.length} invitation(s)
            </span>
          </div>
        </div>
      )}

      {error && <AuthBanner tone="error">{error}</AuthBanner>}

      <footer className={styles.actions} style={{ marginTop: 24 }}>
        {step > 1
          ? <button type="button" className={styles.quiet} onClick={() => setStep((c) => c - 1)} disabled={submitting || saving}>
              <ArrowLeft size={16} /> Back
            </button>
          : <span />}
        {step < TOTAL_STEPS
          ? <button type="button" className="sfa-submit" style={{ width: "auto" }} onClick={next} disabled={saving || submitting}>
              {saving ? <Loader2 size={16} className={styles.spin} /> : null} Continue <ArrowRight size={16} />
            </button>
          : completionUnresolved
            ? <button type="button" className="sfa-submit" style={{ width: "auto" }} onClick={recheckCompletion} disabled={submitting}>
                {submitting ? <Loader2 size={17} className={styles.spin} /> : <Check size={17} />} Check again
              </button>
            : <button type="button" className="sfa-submit" style={{ width: "auto" }} onClick={finish} disabled={submitting || saving}>
                {submitting ? <Loader2 size={17} className={styles.spin} /> : <Check size={17} />} Create company
              </button>}
      </footer>
      <p className={styles.saved}>{saving ? "Saving…" : "Your progress saves automatically"}</p>
    </>,
  );
}
