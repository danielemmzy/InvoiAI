"use client";

/**
 * SET-02 — My account (`Settings / My account`).
 * SET-03 — Security and MFA (`Settings / My account`).
 *
 * Approved panels (Premium V3 Screen Review p38):
 *   SET-02: six labelled fields (First name, Last name, Email, Phone,
 *           Time zone, Language / display locale) + footer actions
 *           Manage security / Change password / Save profile.
 *   SET-03: read-outs for Authenticator, Recovery codes and Sessions, with
 *           Set up / manage authenticator, Regenerate recovery codes, Sign out.
 *
 * Data honesty: the account contract (`GET /auth/me`) reports the sign-in email
 * and id only; there is no profile-update endpoint. The two name fields are
 * therefore the derived display name, Phone has no contract value and Save
 * profile reports the missing write contract instead of pretending to save.
 */

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { authApi } from "@/api/auth";
import { settingsApi } from "@/api/settings";
import { useAppStore } from "@/store/useAppStore";
import { displayName } from "@/components/stitch/shellIdentity";
import {
  BoardFooter,
  BoardInput,
  BoardPage,
  BoardPanel,
  FooterLink,
  FormGrid,
  ReadoutField,
} from "@/components/boards/BoardKit";

function splitName(email?: string | null): { first: string; last: string } {
  const parts = displayName(email).split(" ").filter(Boolean);
  return { first: parts[0] ?? "", last: parts.slice(1).join(" ") };
}

export function MyAccountBoard() {
  const user = useAppStore((state) => state.user);
  const workspace = useAppStore((state) => state.activeWorkspace);
  const initial = splitName(user?.email);
  const [first, setFirst] = useState(initial.first);
  const [last, setLast] = useState(initial.last);
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState<string | null>(null);

  const settings = useQuery({ queryKey: ["settings"], queryFn: settingsApi.get, staleTime: 60_000 });
  const timezone = settings.data?.settings?.timezone ?? workspace?.currency ?? "";
  const locale = settings.data?.settings?.default_language ?? "";

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">My account</h1>
          <p className="v3-page-sub">Complete the details, then review your changes.</p>
        </div>
      </div>

      <BoardPanel label="Account details">
        <FormGrid>
          <BoardInput label="First name" id="acct-first" value={first} onChange={setFirst} placeholder="First name" />
          <BoardInput label="Last name" id="acct-last" value={last} onChange={setLast} placeholder="Last name" />
          <BoardInput label="Email" id="acct-email" value={user?.email ?? ""} disabled />
          <BoardInput label="Phone" id="acct-phone" value={phone} onChange={setPhone} placeholder="Optional" />
          <BoardInput
            label="Time zone"
            id="acct-tz"
            value={timezone}
            disabled
            hint={timezone ? "Workspace default time zone" : "Not reported by the account contract"}
          />
          <BoardInput
            label="Language / display locale"
            id="acct-locale"
            value={locale}
            disabled
            hint={locale ? "Workspace default language" : "Not reported by the account contract"}
          />
        </FormGrid>
        {note ? (
          <p className="v3-board-field-note" role="status" style={{ margin: 0 }}>{note}</p>
        ) : null}
      </BoardPanel>

      <BoardFooter>
        <FooterLink href="/dashboard/settings/security">Manage security</FooterLink>
        <Link href="/forgot-password" className="v3-btn v3-btn--secondary v3-board-footer-btn">
          Change password
        </Link>
        <button
          type="button"
          className="v3-btn v3-btn--primary v3-board-footer-btn"
          onClick={() => setNote("The account contract exposes no profile-update endpoint; these details cannot be stored yet.")}
        >
          Save profile
        </button>
      </BoardFooter>
    </BoardPage>
  );
}

export function SecurityMfaBoard() {
  const queryClient = useQueryClient();
  const factors = useQuery({ queryKey: ["mfa-factors"], queryFn: authApi.mfaFactors, staleTime: 60_000 });
  const verified = (factors.data?.factors ?? []).filter((factor) => factor.status === "verified");
  const signOut = useMutation({
    mutationFn: authApi.logout,
    onSuccess: () => {
      queryClient.clear();
      window.location.assign("/login");
    },
    onError: () => toast.error("Sign out could not be completed."),
  });

  const authenticator = factors.isLoading
    ? "Checking enrolled factors…"
    : factors.isError
      ? "Unavailable"
      : verified.length > 0
        ? "Enabled"
        : "Not enrolled";

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Security and MFA</h1>
          <p className="v3-page-sub">Review the record, related evidence and available actions.</p>
        </div>
      </div>

      <BoardPanel label="Security status">
        <FormGrid>
          <ReadoutField
            label="Authenticator"
            value={authenticator}
            note={verified.length > 0 ? verified.map((f) => f.friendly_name || f.type).join(", ") : "Set up a second factor to protect sign-in"}
            tone={verified.length > 0 ? "positive" : "neutral"}
          />
          <ReadoutField
            label="Recovery codes"
            value="Regenerate via required authentication"
            note="Recovery codes are issued only after an authenticated MFA challenge."
          />
          <ReadoutField
            label="Sessions"
            value="Current session"
            note="A session list is shown only when the contract returns one."
          />
        </FormGrid>
      </BoardPanel>

      <BoardFooter>
        <Link href="/mfa?mode=enroll" className="v3-btn v3-btn--secondary v3-board-footer-btn">
          Set up / manage authenticator
        </Link>
        <Link href="/mfa" className="v3-btn v3-btn--secondary v3-board-footer-btn">
          Regenerate recovery codes
        </Link>
        <button
          type="button"
          className="v3-btn v3-btn--primary v3-board-footer-btn"
          onClick={() => signOut.mutate()}
          disabled={signOut.isPending}
        >
          {signOut.isPending ? "Signing out…" : "Sign out"}
        </button>
      </BoardFooter>
    </BoardPage>
  );
}
