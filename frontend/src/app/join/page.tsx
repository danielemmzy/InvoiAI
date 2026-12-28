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
import { AuthBanner } from "@/components/auth/AuthStitchLayout";
import { AuthBoardLayout } from "@/components/auth/AuthBoardLayout";
import { Button, ButtonLink, SelectField, TextField } from "@/components/v3";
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
import "./../onboarding/onb-board.css";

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

/** The approved ONB-JOIN board carries the first rail of the seven-stage flow. */
const SHOWN_TOTAL = 7;

function fitTitle(text: string) {
  const len = Math.max(1, text.length);
  return {
    "--onb-title-desktop": `${Math.min(46, 1163 / len).toFixed(1)}px`,
    "--onb-title-mobile": `${Math.min(33, 650 / len).toFixed(1)}px`,
    "--onb-title-narrow": `${Math.min(28, 500 / len).toFixed(1)}px`,
  } as React.CSSProperties;
}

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

  /* The approved ONB-JOIN board is drawn on the same composition as the
     onboarding stages: the brand panel and a 620 px form column, with the
     STEP 1 OF 7 rail — an invitation is a way into the first stage, not a
     separate journey. */
  const shell = (body: React.ReactNode) => (
    <AuthBoardLayout offset="tall" surface="onb">
      {body}
    </AuthBoardLayout>
  );

  const meter = (
    <>
      <p className="onb-step">STEP 1 OF {SHOWN_TOTAL}</p>
      <div className="onb-rail">
        <i
          style={{ width: `${Math.round((1 / SHOWN_TOTAL) * 100)}%` }}
          role="progressbar"
          aria-label="Onboarding progress"
          aria-valuemin={0}
          aria-valuemax={SHOWN_TOTAL}
          aria-valuenow={1}
        />
      </div>
    </>
  );

  if (phase === "checking") {
    return shell(
      <div className="onb-saved" role="status">
        <Loader2 size={16} className="onb-spin" /> Checking your setup…
      </div>,
    );
  }

  /* Not signed in: the invitation cannot be accepted without an authenticated
     principal, so the token is kept for this tab and the visitor is sent to
     sign in (or create an account) first. */
  if (!authenticated) {
    return shell(
      <>
        <header>
          <h1 className="au-title" style={fitTitle("Join an invited company")}>Join an invited company</h1>
          <p className="au-lede">Sign in to accept your invitation.</p>
        </header>
        {meter}
        <p className="onb-hint">
          An invitation is tied to a person, so we need you signed in before it can be accepted. Your invitation
          is kept for this tab only.
        </p>
        <div className="onb-actions">
          <ButtonLink href="/login" className="au-btn--primary">Sign in</ButtonLink>
          <ButtonLink href="/signup" variant="secondary" className="au-btn--secondary">
            Create an account
          </ButtonLink>
          <div className="onb-links">
            <Link className="onb-link" href="/onboarding?step=role">Create my own company instead</Link>
          </div>
        </div>
      </>,
    );
  }

  const heading = phase === "accepted" ? "You've joined the company" : "Join an invited company";

  return shell(
    <>
      <header>
        <h1 className="au-title" style={fitTitle(heading)}>{heading}</h1>
        <p className="au-lede">
          {phase === "accepted" ? "Opening your workspace…" : "Complete your workspace setup."}
        </p>
      </header>

      {phase === "accepted" ? null : meter}

      {phase === "entry" || phase === "ready" ? (
        <form
          className="onb-form"
          onSubmit={(event) => {
            event.preventDefault();
            void accept(token);
          }}
        >
          {/* Approved board ONB-JOIN: an Invitation field and a role row the
              company administrator supplies. The role is shown exactly as the
              board words it — it is not collected here and never grants
              access. */}
          <TextField
            id="join-token"
            label="Invitation"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            placeholder="Open invitation link / enter supported code"
          />
          <p className="au-sr">The code is used once and is not kept on this device after you join.</p>
          <SelectField
            id="join-role"
            label="Your role"
            disabled
            value="invited"
            options={[{ value: "invited", label: "Provided by company administrator" }]}
          />
        </form>
      ) : null}

      {phase === "accepting" ? (
        <p className="onb-saved" role="status" data-anchor="join-pending">
          <Loader2 size={16} className="onb-spin" /> Checking your invitation…
        </p>
      ) : null}

      {message ? <AuthBanner tone={phase === "refused" ? "error" : "info"}>{message}</AuthBanner> : null}

      <div className="onb-actions">
        {phase === "entry" || phase === "ready" ? (
          <Button
            type="button"
            className="au-btn--primary"
            data-anchor="join-accept"
            onClick={() => void accept(token)}
          >
            Accept invitation
          </Button>
        ) : null}

        {phase === "unresolved" || phase === "later" ? (
          /* Read-only. There is no authoritative way to settle an unresolved
             acceptance yet, so the only honest action is to look at the
             company list — never to send the invitation again. */
          <ButtonLink href="/workspace" className="au-btn--primary">
            Open the company chooser <ArrowRight size={14} />
          </ButtonLink>
        ) : null}

        {phase === "refused" ? (
          <ButtonLink href="/dashboard" className="au-btn--primary">
            Back to your workspace
          </ButtonLink>
        ) : null}

        {phase === "accepted" ? null : (
          <div className="onb-links">
            <Link className="onb-link" href="/onboarding?step=role">
              Create my own company instead
            </Link>
          </div>
        )}
      </div>
    </>,
  );
}
