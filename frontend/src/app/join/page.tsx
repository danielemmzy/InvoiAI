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
import { ArrowRight, Loader2 } from "lucide-react";
import { membersApi } from "@/api/members";
import { workspacesApi } from "@/api/workspaces";
import { AuthBanner, AuthSplitLayout } from "@/components/auth/AuthStitchLayout";
import {
  classifyInvitationRefusal,
  clearInvitationAttempt,
  clearInvitationToken,
  invitedOrganization,
  invitationRefusalMessage,
  outcomeStillApplies,
  readAcceptanceReceipt,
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

type Phase =
  | "checking"
  | "entry"
  | "ready"
  | "accepting"
  | "accepted"
  | "later"
  | "unresolved"
  | "refused";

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
  // Synchronous fence: React state is not a lock, so a rapid second press would
  // otherwise send a second acceptance.
  const inFlight = useRef(false);
  const viewEpoch = useRef(0);

  /**
   * Open the workspace an accepted membership belongs to. Only an exact
   * backend-named organization id can reach here; a company is never chosen by
   * position, name or "one newly visible membership".
   */
  const land = useCallback(async (workspaceId: string, record: InvitationAttempt, ticket: number) => {
    let workspace: WorkspaceSummary | null = null;
    try {
      workspace = (await workspacesApi.list()).find((entry) => entry.id === workspaceId) ?? null;
    } catch {
      workspace = null;
    }
    if (ticket !== viewEpoch.current) return;
    if (!workspace) {
      // The receipt named an organization this account cannot read yet: the
      // destination is unconfirmed, so nothing is settled and nothing is sent.
      setPhase("later");
      setMessage("Your membership is active. Open the company chooser to select the company you joined.");
      return;
    }
    /* Authoritative success and exact workspace confirmation: settle only this
       attempt (never another principal's) and clear only its token. */
    clearInvitationAttempt(record.userId, record.id);
    clearInvitationToken();
    queryClient.clear();
    setActiveWorkspace(workspace);
    setPhase("accepted");
    router.replace("/dashboard");
  }, [queryClient, router, setActiveWorkspace]);

  /** The invitation was accepted but its destination cannot be proven. */
  const holdAccepted = useCallback((record: InvitationAttempt, note: string) => {
    clearInvitationAttempt(record.userId, record.id);
    clearInvitationToken();
    setPhase("later");
    setMessage(note);
  }, []);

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

    const record: InvitationAttempt = {
      id: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      userId,
      createdAt: new Date().toISOString(),
    };
    const recorded = recordInvitationAttempt(record);
    if (recorded !== "recorded") {
      inFlight.current = false;
      setPhase("refused");
      setMessage(
        recorded === "conflict"
          ? "An earlier invitation is still being confirmed. Check your company chooser before accepting another one."
          : "This browser can't securely record the invitation attempt, so it hasn't been sent. Allow site storage, then try again.",
      );
      return;
    }

    /* Principal fence at the dispatch boundary: an account switch while this
       screen was open must never spend someone else's invitation. */
    if ((useAppStore.getState().user?.user_id ?? "") !== record.userId) {
      clearInvitationAttempt(record.userId, record.id);
      inFlight.current = false;
      setPhase("ready");
      setMessage("Your session changed, so the invitation was not sent. Sign in again and reopen the invitation.");
      return;
    }

    /* The epoch this dispatch belongs to. It is captured once, before the
       request, and compared after every await — success, refusal and failure
       alike — so an A→B→A principal change can never inherit this outcome. */
    const dispatchEpoch = Number(viewEpoch.current);
    const origin = { epoch: dispatchEpoch, principal: record.userId };
    const stillCurrent = () =>
      outcomeStillApplies(origin, {
        epoch: Number(viewEpoch.current),
        principal: useAppStore.getState().user?.user_id ?? "",
      });

    try {
      const answer = await membersApi.acceptInvite(value);
      if (!stillCurrent()) return;

      const receipt = readAcceptanceReceipt(answer, record.userId);
      if (receipt.state === "unconfirmed") {
        // The service answered, but not with a complete authoritative receipt:
        // the acceptance is not confirmed and the answer is not a success.
        setPhase("unresolved");
        setMessage(
          "The invitation service answered without a complete membership receipt, so we can't tell whether your "
          + "invitation was accepted. Check your company list before using the invitation again.",
        );
        return;
      }

      const destination = invitedOrganization(receipt);
      if (destination.state === "proven") {
        await land(destination.workspaceId, record, dispatchEpoch);
        return;
      }
      // Membership confirmed, organization not. A newly visible company is not
      // proof of which company it is, so nothing is selected automatically.
      holdAccepted(
        record,
        "Your membership is active, but InvoiAI can't yet tell which company the invitation belonged to. "
        + "Open the company chooser to select it — nothing else is required.",
      );
    } catch (error) {
      /* The same identity fence on the failure path, against the epoch and
         principal this attempt was dispatched under. A rejected answer for
         principal A must never clear principal B's attempt, settle another
         attempt or change this screen after the session moved on. */
      if (!stillCurrent()) return;

      const status = (error as { response?: { status?: number } })?.response?.status;
      const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      const verdict = classifyInvitationRefusal(status, detail);

      if (verdict.definitive) {
        // A documented refusal: the invitation is certainly not usable, so the
        // attempt settles and a corrected retry is legitimate.
        clearInvitationAttempt(record.userId, record.id);
        if (verdict.refusal === "expired" || verdict.refusal === "not_found") clearInvitationToken();
        setPhase("refused");
        setMessage(invitationRefusalMessage(verdict.refusal));
      } else {
        // Uncertain — an unknown 4xx, a timeout, a rate limit or a transport
        // failure. The server may have acted: the attempt stays, nothing is
        // re-sent, and no claim is made about side effects.
        setPhase("unresolved");
        setMessage(
          (status !== undefined && status >= 400 && status < 500
            ? "The invitation service answered in a way this screen can't settle, so we can't tell whether your "
              + "invitation was accepted. "
            : "We couldn't reach the invitation service, so we can't tell whether your invitation was accepted. ")
          + "Nothing has been sent again. Check your company list before using the invitation a second time.",
        );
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
      setPhase("unresolved");
      if (ticket !== viewEpoch.current) return;
      setMessage(
        "An earlier invitation attempt is still unresolved, so nothing was sent again. "
        + "Check your company list — if the company appears there, the invitation was accepted.",
      );
    })();
    return () => { viewEpoch.current += 1; };
    // The read runs once per principal, not on every render it causes.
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
          {phase === "accepted" ? "Opening your workspace…" : "Complete your workspace setup."}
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
          {/* Approved board ONB-JOIN: an Invitation field, a role row that the
              company administrator supplies, one primary action and one quiet
              alternative. The role is shown exactly as the board words it — it
              is not collected here and never grants access. */}
          <div className="sfa-field">
            <label htmlFor="join-token" className="sfa-label">Invitation</label>
            <input
              id="join-token"
              className="sfa-input"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="Open invitation link / enter supported code"
              aria-describedby="join-token-hint"
            />
            <p className={styles.fieldHint} id="join-token-hint">
              The code is used once and is not kept on this device after you join.
            </p>
          </div>
          <div className="sfa-field">
            <label htmlFor="join-role" className="sfa-label">Your role</label>
            <input
              id="join-role"
              className="sfa-input"
              value="Provided by company administrator"
              readOnly
              aria-readonly="true"
            />
          </div>
          <button type="submit" className="sfa-submit" data-anchor="join-accept">
            Accept invitation
          </button>
          <div className={styles.entryLinks}>
            <Link className={styles.textLink} href="/onboarding?create=1">
              Create my own company instead
            </Link>
          </div>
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
          {/* Read-only. There is no authoritative way to settle an unresolved
              acceptance yet, so the only honest action is to look at the
              company list — never to send the invitation again. */}
          <Link className="sfa-submit" href="/workspace" style={{ textDecoration: "none", textAlign: "center" }}>
            Open the company chooser <ArrowRight size={14} />
          </Link>
        </>
      ) : null}

      {phase === "later" ? (
        <Link className="sfa-submit" href="/workspace" style={{ textDecoration: "none", textAlign: "center" }}>
          Open the company chooser <ArrowRight size={14} />
        </Link>
      ) : null}

      {phase === "refused" ? (
        <Link className={styles.quiet} href="/dashboard" style={{ textDecoration: "none" }}>
          Back to your workspace
        </Link>
      ) : null}
    </>,
  );
}
