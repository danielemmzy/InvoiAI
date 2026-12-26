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
import { Check, Loader2 } from "lucide-react";
import { authApi } from "@/api/auth";
import { onboardingApi, workspacesApi, type OnboardingData } from "@/api/workspaces";
import { countUniqueInviteSeats } from "@/lib/invitePreview";
import { peekInvitationToken } from "@/lib/invitationAcceptance";
import {
  clearCompletionAttempt,
  readCompletionAttempt,
  reconcileCompletion,
  recordCompletionAttempt,
  type OnboardingCompletionAttempt,
} from "@/lib/onboardingCompletionAttempt";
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
  const userId = useAppStore((state) => state.user?.user_id ?? "");
  const [data, setData] = useState<OnboardingData>(DEFAULT_DATA);
  const [step, setStep] = useState(1);
  // ONB-01 — entry and branching. Navigation only: nothing is persisted here.
  const [showEntry, setShowEntry] = useState(false);
  const [entryChoice, setEntryChoice] = useState<"create" | "join">("create");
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
  // A durable attempt from an earlier dispatch (reload, navigation, another tab).
  const [storedAttempt, setStoredAttempt] = useState<OnboardingCompletionAttempt | null>(null);
  // Unreadable attempt storage is uncertainty: a dispatch may already have happened.
  const [attemptUncertain, setAttemptUncertain] = useState(false);
  const [checking, setChecking] = useState(false);
  const [resending, setResending] = useState(false);
  const [resolving, setResolving] = useState(false);
  // Guards every async landing against a stale identity or an unmounted screen.
  const sessionToken = useRef(0);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());

  const persistDraft = useCallback((targetStep: number, answers: OnboardingData) => {
    const operation = saveQueue.current.catch(() => undefined).then(() => onboardingApi.saveDraft(targetStep, answers));
    saveQueue.current = operation.catch(() => undefined);
    return operation;
  }, []);

  /* A visitor holding an invitation belongs on ONB-JOIN, not in company setup.
     The token is held for this tab only, so this check never crosses sessions. */
  useEffect(() => {
    if (peekInvitationToken()) window.location.replace("/join");
  }, []);

  useEffect(() => {
    let active = true;
    /* The shell restores the last active workspace on mount, which advances the
       request context and cancels anything already in flight. That is a
       restart, not a failure: the draft read is retried against the settled
       context instead of showing a load error over a perfectly good draft. */
    const isContextCancel = (value: unknown) =>
      (value as { code?: string } | null)?.code === "ERR_CANCELED" ||
      (value as { name?: string } | null)?.name === "CanceledError";
    const load = (attempt: number): Promise<void> =>
      onboardingApi.getDraft().then((draft) => {
        if (!active) return;
        const restored = { ...DEFAULT_DATA, ...draft.data } as OnboardingData;
        setData(restored);
        setStep(Math.min(TOTAL_STEPS, Math.max(1, draft.step || 1)));
        setInviteText((restored.invite_emails || []).join(", "));
        // A completely empty draft is a first visit: ONB-01 asks the one
        // question that decides where the visitor goes next.
        setShowEntry(!draft.completed && Object.keys(draft.data ?? {}).length === 0);
        setLoaded(true);
      }).catch((error: unknown) => {
        if (!active) return;
        if (isContextCancel(error) && attempt < 2) {
          return new Promise<void>((resolve) => setTimeout(resolve, 60)).then(() => load(attempt + 1));
        }
        setError("We couldn't load your saved setup. Try again.");
        setDraftLoadFailed(true);
      });
    void load(0).finally(() => { if (active) setLoading(false); });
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

  /* An unresolved or unreadable attempt blocks the auto-redirect: an existing
     (unrelated) membership must not be presented as this onboarding's result. */
  useEffect(() => {
    if (workspacesLoading || storedAttempt || attemptUncertain) return;
    const requested = new URLSearchParams(window.location.search).get("create");
    if (workspaces?.length && !requested) window.location.replace("/dashboard");
  }, [workspacesLoading, workspaces, storedAttempt, attemptUncertain]);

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

  /* Approved board footer link: keep the current answers and leave the wizard.
     The draft write is the same one the step transition uses, so nothing is
     lost and nothing is claimed to be confirmed. */
  async function saveAndExit() {
    if (saving || submitting) return;
    setSaving(true);
    try { await persistDraft(step, { ...data, invite_emails: [...data.invite_emails] }); }
    catch { setError("We couldn't save this step. Please try again."); setSaving(false); return; }
    setSaving(false);
    router.push("/workspace");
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

  /*
   * Reconcile a dispatched-but-unanswered completion against the authoritative
   * onboarding draft. The company is identified by the id the backend wrote in
   * the same transaction — never by display name, and never by "first workspace
   * in the list". Returns the created workspace only when that exact id is also
   * visible to this account.
   */
  async function reconcileAttempt(attempt: OnboardingCompletionAttempt) {
    // One read of each: the created company is matched against the same list
    // the ids came from, so a second, possibly staler list can never contradict it.
    const [draft, list] = await Promise.all([
      onboardingApi.getDraft().then((value) => value ?? null).catch(() => null),
      workspacesApi.list().then((value) => value).catch(() => null),
    ]);
    // Identity changed while the reads were in flight: the answer belongs to
    // someone else's session and must not land here.
    if (useAppStore.getState().user?.user_id !== attempt.userId) {
      return { state: "unknown" as const, reason: "Your session changed." };
    }
    const outcome = reconcileCompletion({
      draft,
      workspaceIds: list ? list.map((workspace) => workspace.id) : null,
      attempt,
    });
    if (outcome.state !== "created") return outcome;
    const found = list?.find((workspace) => workspace.id === outcome.workspaceId);
    if (!found) return { state: "unknown" as const, reason: "The company is not available yet." };
    return { state: "created" as const, workspace: found };
  }

  function landOn(workspace: Awaited<ReturnType<typeof onboardingApi.complete>>) {
    queryClient.clear();
    setActiveWorkspace(workspace);
    router.replace("/dashboard");
  }

  /** Resolve an unresolved attempt. Read-only: it never dispatches a creation. */
  async function resolveUnresolvedAttempt(
    attempt: OnboardingCompletionAttempt,
    token: number,
    options: { silentOnNotCreated?: boolean } = {},
  ) {
    const outcome = await reconcileAttempt(attempt);
    if (token !== sessionToken.current) return; // stale response, drop it

    if (outcome.state === "created") {
      clearCompletionAttempt(attempt.userId, attempt.id);
      setStoredAttempt(null);
      setCompletionUnresolved(false);
      setAttemptUncertain(false);
      landOn(outcome.workspace);
      return;
    }
    // Unknown — including an incomplete draft, which is *not* proof that
    // nothing happened: the original request may still be in flight. The
    // attempt stays and only a read-only re-check is offered; no second
    // creation can be dispatched while the outcome is unresolved.
    void options;
    setCompletionUnresolved(true);
    setError(
      outcome.reason === "The saved setup has not recorded a completed company yet."
        ? "Your company setup hasn't come back yet. The first attempt may still be finishing, so check again — "
          + "creating it twice would make a duplicate."
        : "We couldn't confirm whether your company was created. Check again before trying to create it — "
          + "creating it twice would make a duplicate.",
    );
  }

  /* On load, an attempt left behind by an earlier dispatch is resolved by
     reading, never by re-posting. This is what survives a reload or a return
     to this screen. */
  useEffect(() => {
    // Bumping on mount and on unmount invalidates any reconciliation answer that
    // arrives after this screen is gone: a stale response must not land.
    sessionToken.current += 1;
    const token = sessionToken.current;
    if (loading || !userId) return;
    const stored = readCompletionAttempt(userId);
    if (stored.status === "uncertain") {
      setAttemptUncertain(true);
      setCompletionUnresolved(true);
      setError(
        "We can't read the record of your last setup attempt, so we can't tell whether your company was created. "
        + "Check again before creating anything.",
      );
      return;
    }
    if (stored.status === "attempt") {
      setStoredAttempt(stored.attempt);
      setCompletionUnresolved(true);
      setResolving(true);
      void resolveUnresolvedAttempt(stored.attempt, token, { silentOnNotCreated: true })
        .finally(() => { if (sessionToken.current === token) setResolving(false); });
    }
    // The effect is keyed on the two inputs that make the stored attempt
    // readable; re-running it for every state it sets would restart the read.
    return () => { sessionToken.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, userId]);

  async function finish() {
    // A synchronous fence: React state updates are not a lock, so a rapid
    // second click would otherwise post a second company.
    if (completionInFlight.current) return;
    const message = validateAll(data);
    if (message) { setError(message); return; }
    if (storedAttempt || attemptUncertain) {
      setError("An earlier setup attempt is still unresolved. Check again before creating anything.");
      return;
    }
    if (!userId) { setError("Your session could not be confirmed. Sign in again and retry."); return; }

    completionInFlight.current = true;
    setSubmitting(true);
    setError("");

    // Immutable snapshot — the payload cannot shift while the request is in flight.
    const payload: OnboardingData = { ...data, invite_emails: [...data.invite_emails] };
    // What this account could already see. A completed draft that names one of
    // these is an earlier completion, not evidence for this attempt.
    let before: string[] | null = null;
    try {
      before = (await workspacesApi.list()).map((workspace) => workspace.id);
    } catch {
      before = null;
    }
    if (before === null) {
      completionInFlight.current = false;
      setSubmitting(false);
      setError("We couldn't read your companies, so nothing was sent. Try again in a moment.");
      return;
    }
    const attempt: OnboardingCompletionAttempt = {
      id: `onb-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      userId,
      payload: payload as unknown as Record<string, unknown>,
      beforeWorkspaceIds: before,
      createdAt: new Date().toISOString(),
    };

    // Persist the attempt BEFORE any dispatch. Without that protection an
    // unanswered write could not be remembered, so we refuse to send it.
    const recorded = recordCompletionAttempt(attempt);
    if (recorded === "unavailable" || recorded === "uncertain") {
      completionInFlight.current = false;
      setSubmitting(false);
      setAttemptUncertain(recorded === "uncertain");
      setError(
        "This browser can't securely record your setup attempt, so we haven't sent it. "
        + "Allow site storage or use another browser, then try again.",
      );
      return;
    }
    if (recorded === "conflict") {
      // Another unresolved attempt already owns this principal: never replace it.
      completionInFlight.current = false;
      setSubmitting(false);
      setCompletionUnresolved(true);
      setError("An earlier setup attempt is still unresolved. Check again before creating anything.");
      return;
    }

    let draftSaved = true;
    try { await persistDraft(TOTAL_STEPS, payload); }
    catch { draftSaved = false; }

    try {
      const workspace = await onboardingApi.complete(payload);
      clearCompletionAttempt(userId, attempt.id);
      setStoredAttempt(null);
      setCompletionUnresolved(false);
      landOn(workspace);
      return;
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      // A settled 4xx refusal (other than a timeout) means nothing was created.
      const definitive = status !== undefined && status >= 400 && status < 500 && status !== 408;

      if (!definitive) {
        // The company may already exist. Never re-post — reconcile instead.
        const nextToken = ++sessionToken.current;
        setStoredAttempt(attempt);
        await resolveUnresolvedAttempt(attempt, nextToken);
        return;
      }

      // Definitive refusal: the attempt is over, so a corrected retry is legitimate.
      clearCompletionAttempt(userId, attempt.id);
      setStoredAttempt(null);
      setCompletionUnresolved(false);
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

  /**
   * Replay the exact stored completion.
   *
   * `POST /onboarding/complete` is documented as replay-safe: the backend locks
   * the draft row and returns the same workspace for a second call, so this can
   * only ever recover the original company. It re-sends the immutable payload
   * of the stored attempt — never a fresh one — and only for its own principal.
   */
  async function replayCompletion() {
    if (completionInFlight.current || resending || checking) return;
    const attempt = storedAttempt;
    if (!attempt) return;
    // Identity fence immediately before the dispatch.
    if ((useAppStore.getState().user?.user_id ?? "") !== attempt.userId) {
      setError("Your session changed, so nothing was sent. Sign in again and check your setup.");
      return;
    }
    completionInFlight.current = true;
    setResending(true);
    const token = ++sessionToken.current;
    try {
      const workspace = await onboardingApi.complete(attempt.payload as unknown as OnboardingData);
      if (token !== sessionToken.current) return;
      clearCompletionAttempt(attempt.userId, attempt.id);
      setStoredAttempt(null);
      setCompletionUnresolved(false);
      setAttemptUncertain(false);
      landOn(workspace);
    } catch {
      if (token !== sessionToken.current) return;
      await resolveUnresolvedAttempt(attempt, token);
    } finally {
      completionInFlight.current = false;
      setResending(false);
    }
  }

  /** Re-checks an unresolved completion instead of submitting it again. */
  async function recheckCompletion() {
    if (completionInFlight.current || checking) return;
    completionInFlight.current = true;
    setChecking(true);
    try {
      const attempt = storedAttempt;
      if (attempt) {
        const token = ++sessionToken.current;
        await resolveUnresolvedAttempt(attempt, token);
        return;
      }
      if (attemptUncertain) {
        // Unreadable storage means there is no attempt to bind an answer to, so
        // no read can prove this screen's company was created. Nothing is sent
        // and nothing is claimed; the record has to be restored first.
        setError(
          "We still can't read the record of your last setup attempt, so we can't confirm whether your company "
          + "was created. Nothing has been sent again.",
        );
        return;
      }
    } finally {
      completionInFlight.current = false;
      setChecking(false);
    }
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
  /* An unresolved (or unreadable) attempt owns this screen ahead of every other
     state: whatever else failed to load, a company may already exist and the
     only safe action is a read-only re-check. This is what survives a reload,
     navigation and a failed draft read. */
  if (storedAttempt || attemptUncertain) {
    return shell(
      <>
        <h1 className="sfa-form-heading">
          {resolving ? "Checking your workspace setup…" : "We couldn't confirm your company setup."}
        </h1>
        <p className="sfa-form-lede">
          {resolving
            ? "Confirming whether your company was created. Nothing is sent again."
            : "An earlier attempt may already have created your company. Check before trying again — creating it twice would make a duplicate."}
        </p>
        {error && !resolving ? <AuthBanner tone="error">{error}</AuthBanner> : null}
        {resolving
          ? <div className={styles.saved} role="status"><Loader2 size={16} className={styles.spin} /> Checking…</div>
          : (
            <>
              <button
                type="button"
                className="sfa-submit"
                onClick={recheckCompletion}
                disabled={checking || resending}
                data-anchor="completion-check"
              >
                {checking ? <Loader2 size={17} className={styles.spin} /> : <Check size={17} />} Check again
              </button>
              {/* The completion transaction is replay-safe: the backend locks the
                  draft row and returns the same workspace for a second call. So
                  re-sending the *identical* stored payload is a documented replay,
                  never a second company — only while this principal owns the
                  attempt. */}
              {storedAttempt ? (
                <button
                  type="button"
                  className={styles.quiet}
                  onClick={replayCompletion}
                  disabled={checking || resending}
                  data-anchor="completion-replay"
                >
                  {resending ? <Loader2 size={16} className={styles.spin} /> : null} Send my setup again
                </button>
              ) : null}
            </>
          )}
      </>,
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

  /* ONB-01 — “Tell us how you work”.
     The board also asks for a role preference, the number of companies and a
     create-or-join answer. Only the branching has a contract behind it: the
     draft steps are 1…6 and `OnboardingComplete` has no role or company-count
     field. The role question is therefore not collected — a role answer must
     never become a permission, and nothing here may claim to have been saved.
     What is real: choosing “join” is the approved ONB-JOIN route, and choosing
     “create” starts the persisted six-step setup. */
  if (showEntry) {
    return shell(
      <>
        <header className="sfa-form-header">
          <h1 className="sfa-form-heading">Tell us how you work.</h1>
          <p className="sfa-form-lede">Complete your workspace setup.</p>
        </header>

        {/* Approved board ONB-01: STEP 1 OF 7 with the progress meter. The
            board prints the step label only — no percentage. */}
        <div className={styles.progressHead} data-anchor="entry-step">
          <span>STEP 1 OF 7</span>
        </div>
        <div className={styles.progressTrack}>
          <i
            className={styles.progressFill}
            style={{ width: "14%" }}
            role="progressbar"
            aria-label="Onboarding progress"
            aria-valuemin={0}
            aria-valuemax={7}
            aria-valuenow={1}
          />
        </div>

        <div className={`sfa-form ${styles.entryForm}`}>
          {/* The board draws three dropdowns. Only the third has a contract:
              role and company count have no draft or completion field, so they
              are shown in the approved position but are not collected, and they
              never grant a permission. */}
          <div className="sfa-field">
            <label htmlFor="entry-role" className="sfa-label">Your role</label>
            <select id="entry-role" className="sfa-input" disabled aria-describedby="entry-role-hint">
              <option>Set later in company settings</option>
            </select>
            <p className={styles.fieldHint} id="entry-role-hint">
              Role preferences are not recorded yet. Access is granted by your company, never by this answer.
            </p>
          </div>
          <div className="sfa-field">
            <label htmlFor="entry-count" className="sfa-label">How many companies?</label>
            <select id="entry-count" className="sfa-input" disabled aria-describedby="entry-count-hint">
              <option>Set by your memberships</option>
            </select>
            <p className={styles.fieldHint} id="entry-count-hint">
              You can belong to as many companies as you are invited to.
            </p>
          </div>
          <div className="sfa-field">
            <label htmlFor="entry-need" className="sfa-label">What do you need?</label>
            <select
              id="entry-need"
              className="sfa-input"
              data-anchor="entry-need"
              value={entryChoice}
              onChange={(event) => setEntryChoice(event.target.value as "create" | "join")}
            >
              <option value="create">Create a company</option>
              <option value="join">Join a company</option>
            </select>
          </div>

          <button
            type="button"
            className="sfa-submit"
            data-anchor="entry-continue"
            onClick={() => {
              if (entryChoice === "join") router.push("/join");
              else setShowEntry(false);
            }}
          >
            Continue
          </button>

          <div className={styles.entryLinks}>
            <button type="button" className={styles.textLink} onClick={() => router.push("/workspace")}>
              Back
            </button>
            <button type="button" className={styles.textLink} onClick={() => router.push("/workspace")}>
              Save and exit
            </button>
          </div>
        </div>
      </>,
    );
  }

  /* The approved sequence is seven boards: ONB-01 is step 1, so the persisted
     ONB-02…ONB-07 steps are steps 2…7 of the same journey. */
  const shownStep = step + 1;
  const totalShown = TOTAL_STEPS + 1;
  const percent = Math.round((shownStep / totalShown) * 100);

  /* The approved boards ONB-02 … ONB-07 put the heading and its subtitle first
     and the STEP n OF 7 meter directly under them, above the fields. The meter
     prints the step label only — the board shows no percentage. */
  return shell(
    <>
      <header className="sfa-form-header">
        <h1 className="sfa-form-heading">{TITLES[step - 1]}</h1>
        <p className="sfa-form-lede">Complete your workspace setup.</p>
      </header>

      <div className={styles.progressHead}>
        <span>STEP {shownStep} OF {totalShown}</span>
      </div>
      <div className={styles.progressTrack}>
        <i
          className={styles.progressFill}
          style={{ width: `${percent}%` }}
          role="progressbar"
          aria-label="Onboarding progress"
          aria-valuemin={0}
          aria-valuemax={totalShown}
          aria-valuenow={shownStep}
        />
      </div>

      {/* ONB-02 — Your first company */}
      {step === 1 && (
        <div className={`sfa-form ${styles.companyGrid}`}>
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
          <div className="sfa-field">
            <label htmlFor="onb-industry" className="sfa-label">Industry</label>
            {select(data.industry, INDUSTRIES, (v) => update("industry", v), "onb-industry")}
          </div>
          <div className={styles.spanTwo}>
            <ChoiceGroup legend="Company type" name="onb-type" value={data.business_type} options={BUSINESS_TYPES}
              onChange={(v) => update("business_type", v as OnboardingData["business_type"])} />
          </div>
          <p className={`sfa-field-hint ${styles.spanTwo}`}>Your country suggests a base currency. Invoices always keep their original currency.</p>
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

      {/* Approved boards ONB-02 … ONB-07: one full-width primary action, then
          the two quiet links centred beneath it (Back, Save and exit). */}
      <footer className={styles.stepActions}>
        {step < TOTAL_STEPS
          ? <button type="button" className="sfa-submit" onClick={next} disabled={saving || submitting}>
              {saving ? <Loader2 size={16} className={styles.spin} /> : null} Continue
            </button>
          : completionUnresolved
            ? <button type="button" className="sfa-submit" onClick={recheckCompletion} disabled={submitting || checking} data-anchor="completion-check">
                {submitting || checking ? <Loader2 size={17} className={styles.spin} /> : <Check size={17} />} Check again
              </button>
            : <button type="button" className="sfa-submit" onClick={finish} disabled={submitting || saving} data-anchor="completion-create">
                {submitting ? <Loader2 size={17} className={styles.spin} /> : <Check size={17} />} Create company
              </button>}
        <div className={styles.entryLinks}>
          <button
            type="button"
            className={styles.textLink}
            onClick={() => setStep((c) => Math.max(1, c - 1))}
            disabled={step === 1 || submitting || saving}
          >
            Back
          </button>
          <button type="button" className={styles.textLink} onClick={() => void saveAndExit()} disabled={submitting || saving}>
            Save and exit
          </button>
        </div>
      </footer>
      <p className={styles.saved}>{saving ? "Saving…" : "Your progress saves automatically"}</p>
    </>,
  );
}
