"use client";
// ONB-JOIN — Join an invited company. Route: /join
//
// Approved board ONB-JOIN (premium screen review p. 7), rendered in the shared
// authentication composition (`AuthSplitLayout`) beside the ONB-02…ONB-07 steps.
//
// The invitation token is a credential. It is read once from the link, moved to
// sessionStorage for this tab, and stripped from the address bar with
// `history.replaceState` — so a reload keeps the flow, a screenshot or a log
// does not get the token, and nothing durable ever stores it.
//
// The backend is the only authority on whether the invitation can be accepted:
// `POST /members/accept-invite` validates the token, the expiry, the seat limit
// and the membership row. This screen never grants access from anything it
// displays, and it never guesses which company was joined: the invited
// workspace is the one workspace that appeared across the acceptance attempt.

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, Loader2 } from "lucide-react";
import { membersApi } from "@/api/members";
import { workspacesApi } from "@/api/workspaces";
import { AuthBanner, AuthSplitLayout } from "@/components/auth/AuthStitchLayout";
import {
  classifyInvitationRefusal,
  clearInvitationAttempt,
  clearInvitationToken,
  identifyInvitedWorkspace,
  invitationRefusalMessage,
  normalizeInvitationToken,
  peekInvitationToken,
  readInvitationAttempt,
  recordInvitationAttempt,
  stashInvitationToken,
  type InvitationAttempt,
} from "@/lib/invitationAcceptance";
import { useAppStore } from "@/store/useAppStore";
import type { WorkspaceSummary } from "@/types/workspace";
import styles from "./join.module.css";

type Phase = "checking" | "entry" | "ready" | "accepting" | "accepted" | "unresolved" | "refused";

const RETURN_KEY = ["invoiai", "return-after-login"].join(":");

export default function JoinPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const setActiveWorkspace = useAppStore((state) => state.setActiveWorkspace);
  const userId = useAppStore((state) => state.user?.user_id ?? "");
  const authenticated = useAppStore((state) => state.isAuthenticated);

  const [phase, setPhase] = useState<Phase>("checking");
  const [message, setMessage] = useState("");
  const [token, setToken] = useState("");
  const [attempt, setAttempt] = useState<InvitationAttempt | null>(null);
  // Synchronous fence: React state is not a lock, so a rapid second press would
  // otherwise send a second acceptance.
  const inFlight = useRef(false);
  const viewEpoch = useRef(0);

  const land = useCallback((workspace: WorkspaceSummary) => {
    queryClient.clear();
    setActiveWorkspace(workspace);
    setPhase("accepted");
    router.replace("/dashboard");
  }, [queryClient, router, setActiveWorkspace]);

  /**
   * Establish which workspace the accepted membership belongs to.
   * Only a single new membership is evidence; zero or several is not.
   */
  const resolveAccepted = useCallback(async (record: InvitationAttempt) => {
    const ticket = Number(viewEpoch.current);
    let list: Awaited<ReturnType<typeof workspacesApi.list>> | null = null;
    try {
      list = await workspacesApi.list();
    } catch {
      list = null;
    }
    if (ticket !== viewEpoch.current) return; // stale answer, dropped
    if (!list) {
      setAttempt(record);
      setPhase("unresolved");
      setMessage(
        "Your invitation was accepted, but we couldn't load your companies to confirm which one you joined. "
        + "Nothing is sent again — check again when your connection is back.",
      );
      return;
    }
    const outcome = identifyInvitedWorkspace(record.beforeWorkspaceIds, list.map((workspace) => workspace.id));
    if (outcome.state === "identified") {
      const workspace = list.find((entry) => entry.id === outcome.workspaceId) ?? null;
      clearInvitationAttempt(record.userId, record.id);
      clearInvitationToken();
      setAttempt(null);
      if (workspace) { land(workspace); return; }
      setPhase("unresolved");
      setMessage("Your invitation was accepted. Open the company chooser to pick the company you joined.");
      return;
    }
    // The membership cannot be identified from the evidence. Nothing is guessed
    // and nothing is re-sent: the attempt stays unresolved so a reload, a
    // navigation or a return to this screen keeps offering read-only recovery.
    setAttempt(record);
    setPhase("unresolved");
    setMessage(
      outcome.state === "ambiguous"
        ? "Your invitation was accepted, but more than one new company appeared, so we can't tell which one it was. "
          + "Open the company chooser to pick it yourself."
        : "We couldn't confirm which company the invitation joined — no new company appeared on this account yet. "
          + "Open the company chooser to look for it, or check again.",
    );
  }, [land]);

  async function accept(activeToken: string) {
    if (inFlight.current) return;
    const value = normalizeInvitationToken(activeToken);
    if (!value) {
      setPhase("ready");
      setMessage("Enter the invitation code from your email.");
      return;
    }
    if (!userId) {
      setPhase("ready");
      setMessage("Your session could not be confirmed. Sign in again and reopen the invitation.");
      return;
    }
    inFlight.current = true;
    setPhase("accepting");
    setMessage("");

    // The set of companies this account can see before the acceptance. It is the
    // only evidence that can identify the invited workspace afterwards.
    let before: string[] | null = null;
    try {
      before = (await workspacesApi.list()).map((workspace) => workspace.id);
    } catch {
      before = null;
    }
    if (before === null) {
      inFlight.current = false;
      setPhase("refused");
      setMessage(
        "We couldn't read your companies, so the invitation has not been used. Try again in a moment.",
      );
      return;
    }

    const record: InvitationAttempt = {
      id: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      userId,
      beforeWorkspaceIds: before,
      createdAt: new Date().toISOString(),
    };
    const recorded = recordInvitationAttempt(record);
    if (recorded !== "recorded") {
      inFlight.current = false;
      setPhase("refused");
      setMessage(
        recorded === "conflict"
          ? "An earlier invitation is still being confirmed. Check again before accepting another one."
          : "This browser can't securely record the invitation attempt, so it hasn't been sent. Allow site storage, then try again.",
      );
      return;
    }

    try {
      await membersApi.acceptInvite(value);
      setAttempt(record);
      await resolveAccepted(record);
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response?.status;
      const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      const refusal = classifyInvitationRefusal(status, detail);
      if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429) {
        // A settled refusal: the invitation was not used, so it can be corrected.
        clearInvitationAttempt(userId, record.id);
        if (refusal === "expired" || refusal === "not_found") clearInvitationToken();
        setPhase("refused");
        setMessage(invitationRefusalMessage(refusal));
      } else {
        // The answer is ambiguous: the membership may exist. Reconcile, never re-send.
        setAttempt(record);
        await resolveAccepted(record);
      }
    } finally {
      inFlight.current = false;
    }
  }

  /* ONB-JOIN entry: take the token from the link (or keep the one this tab
     already holds), then remove it from the address bar. */
  useEffect(() => {
    let active = true;
    void (async () => {
      const fromLink = normalizeInvitationToken(new URLSearchParams(window.location.search).get("token") ?? "");
      const value = fromLink || peekInvitationToken();
      if (fromLink) {
        stashInvitationToken(fromLink);
        const url = new URL(window.location.href);
        url.searchParams.delete("token");
        window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
      }
      /* Signing in must come back here, not to the dashboard. The shared client
         consumes this key after a successful sign in. */
      try {
        if (!useAppStore.getState().isAuthenticated) sessionStorage.setItem(RETURN_KEY, "/join");
      } catch { /* session storage may be unavailable */ }
      if (!active) return;
      setToken(value);
      setPhase(value ? "ready" : "entry");
    })();
    return () => { active = false; };
  }, []);

  /* An unresolved acceptance from an earlier visit is reconciled by reading —
     never by re-sending. This is what survives a reload or a return to /join. */
  useEffect(() => {
    if (!userId) return;
    viewEpoch.current += 1;
    const ticket = Number(viewEpoch.current);
    void (async () => {
      const stored = readInvitationAttempt(userId);
      if (stored.status === "uncertain") {
        setPhase("unresolved");
        setMessage(
          "We can't read the record of your last invitation attempt, so we can't tell whether it was accepted. "
          + "Check again before using the invitation again.",
        );
        return;
      }
      if (stored.status !== "attempt") return;
      setAttempt(stored.attempt);
      setPhase("unresolved");
      setMessage("Confirming your invitation against the companies on this account…");
      await workspacesApi.list().then((list) => {
        if (ticket !== viewEpoch.current) return;
        const outcome = identifyInvitedWorkspace(stored.attempt.beforeWorkspaceIds, list.map((w) => w.id));
        if (outcome.state === "identified") {
          const workspace = list.find((entry) => entry.id === outcome.workspaceId) ?? null;
          clearInvitationAttempt(stored.attempt.userId, stored.attempt.id);
          clearInvitationToken();
          setAttempt(null);
          if (workspace) { land(workspace); return; }
        }
        setMessage(
          outcome.state === "ambiguous"
            ? "More than one new company appeared, so we can't tell which one the invitation was for. Open the company chooser to pick it."
            : "No new company appeared on this account yet. The invitation may not have been accepted — check again.",
        );
      }).catch(() => {
        if (ticket !== viewEpoch.current) return;
        setMessage("We couldn't load your companies. Nothing is sent again — check again when your connection is back.");
      });
    })();
    return () => { viewEpoch.current += 1; };
    // The read must run once per principal, not on every render it causes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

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

  if (phase === "checking") {
    return shell(
      <div className={styles.status} role="status">
        <Loader2 size={16} className={styles.spin} /> Checking your setup…
      </div>,
    );
  }

  /* Not signed in: the invitation cannot be accepted without an authenticated
     principal, so the token is kept for this tab and the visitor is sent to
     sign in (or create an account) first. */
  if (!authenticated) {
    return shell(
      <>
        <header className="sfa-form-header">
          <h1 className="sfa-form-heading">Join an invited company</h1>
          <p className="sfa-form-lede">Sign in to accept your invitation.</p>
        </header>
        <p className={styles.lede}>
          An invitation is tied to a person, so we need you signed in before it can be accepted. Your invitation
          is kept for this tab only.
        </p>
        <Link className="sfa-submit" href="/login" style={{ textDecoration: "none", textAlign: "center" }}>
          Sign in
        </Link>
        <Link className={styles.quiet} href="/signup" style={{ textDecoration: "none" }}>
          Create an account
        </Link>
        <p className={styles.hint}>
          New to InvoiAI? Create your account first — the invitation is applied as soon as you are signed in.
        </p>
      </>,
    );
  }

  const heading = phase === "accepted" ? "You've joined the company" : "Join an invited company";

  return shell(
    <>
      <header className="sfa-form-header">
        <h1 className="sfa-form-heading">{heading}</h1>
        <p className="sfa-form-lede">
          {phase === "accepted"
            ? "Opening your workspace…"
            : "Accept the invitation from your email to join your team's workspace."}
        </p>
      </header>

      {phase === "entry" || phase === "ready" ? (
        <form
          className={`sfa-form ${styles.form}`}
          onSubmit={(event) => {
            event.preventDefault();
            void accept(token);
          }}
        >
          <div className="sfa-field">
            <label htmlFor="join-token" className="sfa-label">Invitation code</label>
            <input
              id="join-token"
              className="sfa-input"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="Paste the code from your invitation"
              aria-describedby="join-token-hint"
            />
            <p className={styles.fieldHint} id="join-token-hint">
              The code is used once and is not stored on this device after you join.
            </p>
          </div>
          <button type="submit" className="sfa-submit" data-anchor="join-accept">
            <Check size={17} /> Join company
          </button>
        </form>
      ) : null}

      {phase === "accepting" ? (
        <div className={styles.status} role="status" data-anchor="join-pending">
          <Loader2 size={16} className={styles.spin} /> Checking your invitation…
        </div>
      ) : null}

      {message ? <AuthBanner tone={phase === "refused" ? "error" : "info"}>{message}</AuthBanner> : null}

      {phase === "unresolved" ? (
        <>
          <button
            type="button"
            className="sfa-submit"
            data-anchor="join-recheck"
            onClick={() => {
              if (attempt) { void resolveAccepted(attempt); return; }
              if (userId) {
                const stored = readInvitationAttempt(userId);
                if (stored.status === "attempt") void resolveAccepted(stored.attempt);
              }
            }}
          >
            <Check size={17} /> Check again
          </button>
          <Link className={styles.quiet} href="/workspace" style={{ textDecoration: "none" }}>
            Open the company chooser <ArrowRight size={14} />
          </Link>
        </>
      ) : null}

      {phase === "refused" ? (
        <Link className={styles.quiet} href="/dashboard" style={{ textDecoration: "none" }}>
          Back to your workspace
        </Link>
      ) : null}
    </>,
  );
}
