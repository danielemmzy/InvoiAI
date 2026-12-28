"use client";

/**
 * SET-05A — Invite teammates (`Settings / Team & access`).
 * SET-05B — Member permissions and removal (`Settings / Team & access`).
 *
 * Approved panels (Premium V3 Screen Review p40):
 *   SET-05A: Email address / Role / Message (optional) with Send invitation,
 *            Add another email and Cancel.
 *   SET-05B: Member / Role / Effective permissions with Confirm role change,
 *            Remove member and Back.
 *
 * Role changes are gated by `gateTeamMutation` before any request leaves, and
 * the invitation result keeps the contract's own wording (delivery is not
 * reported).
 */

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { membersApi } from "@/api/members";
import { useAppStore } from "@/store/useAppStore";
import {
  ASSIGNABLE_ROLES,
  ROLE_LABEL,
  gateTeamMutation,
  invitationCreatedMessage,
  validateInvite,
} from "@/lib/teamAccess";
import {
  BoardFooter,
  BoardInput,
  BoardPage,
  BoardPanel,
  BoardSelect,
  FooterLink,
  FormGrid,
  ReadoutField,
} from "@/components/boards/BoardKit";

const ROLE_OPTIONS = ASSIGNABLE_ROLES.map((role) => ({ value: role, label: ROLE_LABEL[role] }));

export function InviteTeammatesBoard() {
  const queryClient = useQueryClient();
  const actorRole = useAppStore((state) => state.activeWorkspace?.role);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<string>("ap_member");
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<string | null>(null);

  const invite = useMutation({
    mutationFn: (payload: { email: string; role: "admin" | "ap_member" | "approver" }) =>
      membersApi.invite(payload),
    onSuccess: (data) => {
      const wording = invitationCreatedMessage(
        (data ?? {}) as { invite_email?: string | null; status?: string | null },
      );
      setResult(wording);
      toast.success(wording);
      setEmail("");
      queryClient.invalidateQueries({ queryKey: ["members"] });
    },
    onError: () => toast.error("The invitation could not be created."),
  });

  function submit() {
    const invalid = validateInvite({ email, role });
    if (invalid) {
      setResult(invalid);
      return;
    }
    const gate = gateTeamMutation("invite", { actorRole, nextRole: role });
    if (!gate.ok) {
      setResult(gate.reason);
      return;
    }
    invite.mutate({ email: email.trim(), role: role as "admin" | "ap_member" | "approver" });
  }

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Invite teammates</h1>
          <p className="v3-page-sub">Complete the details, then review your changes.</p>
        </div>
      </div>

      <BoardPanel label="Invitation details">
        <FormGrid>
          <BoardInput
            label="Email address"
            id="invite-email"
            type="email"
            value={email}
            onChange={setEmail}
            placeholder="teammate@example.com"
          />
          <BoardSelect label="Role" id="invite-role" value={role} onChange={setRole} options={ROLE_OPTIONS} />
          <BoardInput
            label="Message (optional)"
            id="invite-message"
            value={message}
            onChange={setMessage}
            placeholder="Optional if supported"
            hint="The invitation contract does not carry a message field; it is recorded here only."
          />
        </FormGrid>
        {result ? (
          <p className="v3-board-field-note" role="status" style={{ margin: 0 }}>{result}</p>
        ) : null}
      </BoardPanel>

      <BoardFooter>
        <FooterLink href="/dashboard/settings/organization-access">Cancel</FooterLink>
        <button
          type="button"
          className="v3-btn v3-btn--secondary v3-board-footer-btn"
          onClick={() => {
            setResult(null);
            setEmail("");
          }}
        >
          Add another email
        </button>
        <button
          type="button"
          className="v3-btn v3-btn--primary v3-board-footer-btn"
          onClick={submit}
          disabled={invite.isPending}
        >
          {invite.isPending ? "Sending…" : "Send invitation"}
        </button>
      </BoardFooter>
    </BoardPage>
  );
}

export function MemberPermissionsBoard() {
  const queryClient = useQueryClient();
  const workspace = useAppStore((state) => state.activeWorkspace);
  const user = useAppStore((state) => state.user);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [nextRole, setNextRole] = useState<string>("");
  const [result, setResult] = useState<string | null>(null);

  const members = useQuery({ queryKey: ["members"], queryFn: membersApi.list, staleTime: 30_000 });
  const rows = useMemo(() => (Array.isArray(members.data) ? members.data : []), [members.data]);
  const selected = rows.find((row) => row.id === selectedId) ?? rows.find((row) => row.id) ?? null;

  const changeRole = useMutation({
    mutationFn: (input: { id: string; role: string }) => membersApi.changeRole(input.id, input.role),
    onSuccess: () => {
      setResult("The role change was accepted by the service.");
      queryClient.invalidateQueries({ queryKey: ["members"] });
    },
    onError: () => setResult("The role change could not be completed."),
  });
  const remove = useMutation({
    mutationFn: (id: string) => membersApi.remove(id),
    onSuccess: () => {
      setResult("The member was removed from the workspace.");
      queryClient.invalidateQueries({ queryKey: ["members"] });
    },
    onError: () => setResult("The member could not be removed."),
  });

  const actorMembership = rows.find((row) => row.user_id === user?.user_id);
  const targetRole = selected?.role ?? "";
  const effectiveRole = nextRole || targetRole;

  function confirmRole() {
    if (!selected) return;
    const gate = gateTeamMutation("change_role", {
      actorRole: workspace?.role,
      actorMembershipId: actorMembership?.id,
      targetMembershipId: selected.id,
      targetRole,
      targetOrgId: selected.org_id,
      activeWorkspaceId: workspace?.id,
      nextRole: effectiveRole,
    });
    if (!gate.ok) return setResult(gate.reason);
    changeRole.mutate({ id: selected.id, role: effectiveRole });
  }

  function removeMember() {
    if (!selected) return;
    const gate = gateTeamMutation("remove", {
      actorRole: workspace?.role,
      actorMembershipId: actorMembership?.id,
      targetMembershipId: selected.id,
      targetRole,
      targetOrgId: selected.org_id,
      activeWorkspaceId: workspace?.id,
      ownersAfter: 0,
    });
    if (!gate.ok) return setResult(gate.reason);
    remove.mutate(selected.id);
  }

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Member permissions and removal</h1>
          <p className="v3-page-sub">Review the record, related evidence and available actions.</p>
        </div>
      </div>

      {rows.length > 0 ? (
        <BoardPanel label="Choose member">
          <div className="v3-board-field">
            <label htmlFor="member-picker" className="v3-filter-label">Choose member</label>
            <select
              id="member-picker"
              className="v3-board-input v3-board-select"
              value={selected?.id ?? ""}
              onChange={(event) => setSelectedId(event.target.value)}
            >
              {rows.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.invite_email || row.user_id}
                </option>
              ))}
            </select>
          </div>
        </BoardPanel>
      ) : null}

      {members.isLoading ? (
        <BoardPanel label="Member"><span className="v3-board-field-note">Loading members…</span></BoardPanel>
      ) : !selected ? (
        <BoardPanel label="Member">
          <span className="v3-board-field-note" role="status">No member was reported for this workspace.</span>
        </BoardPanel>
      ) : (
        <BoardPanel label="Member details">
          <FormGrid>
            <ReadoutField
              label="Member"
              value={selected.invite_email || selected.user_id}
              id="member-identity"
            />
            <div className="v3-board-field">
              <label htmlFor="member-role" className="v3-filter-label">Role</label>
              <select
                id="member-role"
                className="v3-board-input v3-board-select"
                value={effectiveRole}
                onChange={(event) => setNextRole(event.target.value)}
              >
                {ROLE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
                {targetRole === "owner" ? <option value="owner">{ROLE_LABEL.owner}</option> : null}
              </select>
            </div>
            <ReadoutField
              label="Effective permissions"
              value={targetRole ? `${ROLE_LABEL[targetRole as keyof typeof ROLE_LABEL] ?? targetRole} · returned by the member contract` : "Unavailable"}
              note="The member contract reports the role; a per-permission list is not reported."
            />
          </FormGrid>
          {result ? (
            <p className="v3-board-field-note" role="status" style={{ margin: 0 }}>{result}</p>
          ) : null}
        </BoardPanel>
      )}

      <BoardFooter>
        <FooterLink href="/dashboard/settings/organization-access">Back</FooterLink>
        <button
          type="button"
          className="v3-btn v3-btn--secondary v3-board-footer-btn"
          onClick={removeMember}
          disabled={!selected || remove.isPending}
        >
          Remove member
        </button>
        <button
          type="button"
          className="v3-btn v3-btn--primary v3-board-footer-btn"
          onClick={confirmRole}
          disabled={!selected || changeRole.isPending}
        >
          Confirm role change
        </button>
      </BoardFooter>
    </BoardPage>
  );
}
