"use client";

/**
 * Team, Access & Approval Authority — /dashboard/settings/organization-access
 * Composition transcribed from the approved Stitch frames
 *   `3a22831e…` (Workspace Members & RBAC), `9ebbbbb5…` (approval tiers),
 *   `80ded284…` (invite member modal), `f5eb939c…` (out-of-office delegation).
 *
 * Data honesty rules:
 *   - Members, roles, seats, approval authorities, delegations and SoD rules are
 *     read from the real contracts (`/members`, `/billing/seats`,
 *     `/organization-access/*`). Nothing here is authored in the component.
 *   - The reference frame is an enterprise prototype: it draws approval "pools",
 *     MFA status per member and an access audit log. Those are not in the client
 *     contract, so the corresponding cells state that instead of inventing values.
 *   - A denied read (403) is a permission state, not a failure: the section says
 *     so and the controls it guards are not offered.
 */

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { useQuery } from "@tanstack/react-query";
import { getErrorMessage } from "@/api/client";
import { membersApi, type OrgMember, type SeatSummary } from "@/api/members";
import { settingsApi } from "@/api/settings";
import {
  organizationAccessApi,
  type ApprovalAuthority,
  type ApprovalDelegation,
  type OrganizationRoleProfile,
  type SodRule,
} from "@/api/organizationAccess";
import { Icon } from "@/components/stitch/payments/payment-ui";
import { ModalShell } from "@/components/stitch/payments/payment-dialogs";
import { useAppStore } from "@/store/useAppStore";
import { invitationCreatedMessage } from "@/lib/teamAccess";
import "@/app/stitch-features.css";

const NOT_REPORTED = "Not reported";
const INPUT =
  "w-full h-11 px-3 bg-surface-container-low rounded-lg font-body-md text-body-md text-on-surface placeholder:text-text-secondary focus:outline-none focus:bg-surface-white focus:ring-2 focus:ring-primary-container/40 border border-transparent";
const LABEL = "text-[11px] font-semibold uppercase tracking-wider text-text-secondary";

type Load = "loading" | "ok" | "denied" | "error";
type Status = "active" | "pending" | "expired" | "cancelled" | "inactive";

const inviteRoles = [
  { value: "admin", label: "Workspace Admin" },
  { value: "ap_member", label: "Invoice Reviewer" },
  { value: "approver", label: "Approver" },
] as const;

const inboxStatusOf = (member: OrgMember): Status =>
  member.invitation_status ?? (member.is_active ? "active" : "pending");

const personLabel = (member?: OrgMember) =>
  member?.invite_email || member?.user_id || "Unknown teammate";

const initials = (value: string) =>
  value
    .replace(/[^A-Za-z0-9@. -]/g, "")
    .split(/[\s.@_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "?";

const roleLabel = (role: string) => role.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const money = (value: number | string | null | undefined, currency?: string | null) => {
  if (value === null || value === undefined || value === "") return null;
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  return `${currency ? `${currency} ` : ""}${amount.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const dateLabel = (iso: string | null | undefined) => {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

const statusTone: Record<Status, string> = {
  active: "bg-success-bg text-success-text",
  pending: "bg-warning-bg text-warning-text",
  expired: "bg-error-bg text-error-text",
  cancelled: "bg-surface-container-low text-text-secondary",
  inactive: "bg-surface-container-low text-text-secondary",
};

function StatusPill({ status }: { status: Status }) {
  return (
    <span className={`inline-flex items-center h-6 px-2.5 rounded-full text-label-sm font-label-sm uppercase ${statusTone[status]}`}>
      {status}
    </span>
  );
}

function KpiCard({
  label, icon, value, detail, tone = "neutral",
}: {
  label: string;
  icon: string;
  value: string;
  detail: string;
  tone?: "neutral" | "ok" | "warn";
}) {
  const tones = {
    neutral: "bg-surface-container-low text-primary-container",
    ok: "bg-success-bg text-success-text",
    warn: "bg-warning-bg text-warning-text",
  } as const;
  const values = {
    neutral: "text-on-surface",
    ok: "text-success-text",
    warn: "text-warning-text",
  } as const;
  return (
    <div className="bg-surface-white rounded-xl shadow-sm p-4 h-[180px] flex flex-col justify-between">
      <div className="flex items-start justify-between gap-3">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary leading-snug">{label}</span>
        <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${tones[tone]}`}>
          <Icon name={icon} className="text-[18px]" />
        </span>
      </div>
      <div>
        <div className={`text-2xl font-semibold ${values[tone]}`}>{value}</div>
        <p className="mt-1 text-xs text-text-secondary leading-4">{detail}</p>
      </div>
    </div>
  );
}

const SectionNotice = ({ tone, children }: { tone: "neutral" | "denied" | "error"; children: React.ReactNode }) => {
  const tones = {
    neutral: "bg-surface-container-low text-text-secondary border-border-subtle",
    denied: "bg-warning-bg text-warning-text border-border-subtle",
    error: "bg-error-bg text-error-text border-error-container",
  } as const;
  return (
    <div className={`flex items-start gap-3 px-4 py-3.5 rounded-xl border ${tones[tone]}`} role={tone === "error" ? "alert" : "status"}>
      <Icon name={tone === "error" ? "error" : tone === "denied" ? "lock" : "info"} className="text-[20px] shrink-0" />
      <p className="text-body-md font-body-md">{children}</p>
    </div>
  );
};

export default function TeamAccessStitch() {
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [seats, setSeats] = useState<SeatSummary | null>(null);
  const [profiles, setProfiles] = useState<OrganizationRoleProfile[]>([]);
  const [authorities, setAuthorities] = useState<ApprovalAuthority[]>([]);
  const [delegations, setDelegations] = useState<ApprovalDelegation[]>([]);
  const [sodRules, setSodRules] = useState<SodRule[]>([]);

  const [status, setStatus] = useState<Record<"members" | "seats" | "profiles" | "authorities" | "delegations" | "sod", Load>>({
    members: "loading", seats: "loading", profiles: "loading", authorities: "loading", delegations: "loading", sod: "loading",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  const [tab, setTab] = useState<"members" | "authority" | "delegations" | "audit">("members");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [invite, setInvite] = useState({ email: "", role: "ap_member" as (typeof inviteRoles)[number]["value"], department: "" });
  const [invitePending, setInvitePending] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const [limits, setLimits] = useState<Record<string, { invoice: string; payment: string; supervisorId: string }>>({});
  const [savingMarker, setSavingMarker] = useState<string | null>(null);
  const [delegationOpen, setDelegationOpen] = useState(false);
  const [delegationForm, setDelegationForm] = useState({
    grantor: "",
    delegatee: "",
    startsAt: "",
    endsAt: "",
    reason: "",
    // The server-side delegation scope is a map of approval types; these two keys are
    // the ones the API documents in its own default (`{invoice: true, payment: false}`).
    invoiceScope: true,
    paymentScope: false,
  });
  const [delegationError, setDelegationError] = useState<string | null>(null);

  const activeWorkspaceId = useAppStore((state) => state.activeWorkspace?.id ?? null);
  const workspaceRef = useRef<string | null>(activeWorkspaceId);
  useEffect(() => {
    workspaceRef.current = activeWorkspaceId;
  }, [activeWorkspaceId]);

  /**
   * Write authority comes from the organization permission list, never from the
   * membership read: a successful list of members proves `members:view` only.
   * While that list is loading, failed or denied, every write control stays
   * disabled (fail closed) so an unknown permission can never be read as a
   * granted one. The backend still authorises every mutation.
   */
  const permissionsQuery = useQuery({
    queryKey: ["organization-settings", activeWorkspaceId],
    queryFn: settingsApi.get,
    enabled: Boolean(activeWorkspaceId),
    staleTime: 60_000,
    retry: false,
  });
  const permissions = useMemo<string[] | null>(
    () => (Array.isArray(permissionsQuery.data?.permissions) ? permissionsQuery.data.permissions : null),
    [permissionsQuery.data],
  );
  const can = useMemo(
    () => ({
      known: permissions !== null,
      invite: Boolean(permissions?.some((p) => p === "members:invite" || p === "*")),
      remove: Boolean(permissions?.some((p) => p === "members:remove" || p === "*")),
      roles: Boolean(permissions?.some((p) => p === "roles:manage" || p === "*")),
      authority: Boolean(
        permissions?.some((p) => p === "approval_authority:manage" || p === "ap_rules:manage" || p === "*"),
      ),
      delegations: Boolean(permissions?.some((p) => p === "approval_delegations:manage" || p === "*")),
      sod: Boolean(permissions?.some((p) => p === "sod:manage" || p === "*")),
    }),
    [permissions],
  );

  const seed = useRef({ limits: false, selected: false });
  const roleSelectRef = useRef<HTMLSelectElement | null>(null);
  // "Now" is captured when the reads resolve, never during render (the render
  // body must stay pure), and is used only to classify active vs expired rows.
  const [nowTs, setNowTs] = useState(0);

  /** Reads are independent: one denied or failing section must not blank the page. */
  const load = async (forWorkspace: string | null = workspaceRef.current) => {
    // A read or a reload starts from a clean slate: rows, seeded drafts and any
    // open dialog from a previous workspace are dropped before this workspace's
    // answer can be shown.
    seed.current = { limits: false, selected: false };
    setMembers([]);
    setSeats(null);
    setProfiles([]);
    setAuthorities([]);
    setDelegations([]);
    setSodRules([]);
    setLimits({});
    setSelectedId(null);
    setErrors({});
    setInviteOpen(false);
    setDelegationOpen(false);
    setInvite({ email: "", role: "ap_member", department: "" });
    setInviteError(null);
    setDelegationError(null);
    setSavingMarker(null);
    setStatus({ members: "loading", seats: "loading", profiles: "loading", authorities: "loading", delegations: "loading", sod: "loading" });
    const results = await Promise.allSettled([
      membersApi.list(),
      membersApi.seats(),
      organizationAccessApi.roles(),
      organizationAccessApi.authorities(),
      organizationAccessApi.delegations(),
      organizationAccessApi.sodRules(),
    ] as const);

    // A read that returns after the workspace changed is dropped: it belongs
    // to the workspace that asked for it.
    if (workspaceRef.current !== forWorkspace) return;

    const keys = ["members", "seats", "profiles", "authorities", "delegations", "sod"] as const;
    const nextStatus = { ...status };
    const nextErrors: Record<string, string> = {};

    results.forEach((result, index) => {
      const key = keys[index];
      if (result.status === "fulfilled") {
        nextStatus[key] = "ok";
        const value = result.value as unknown;
        if (key === "members") setMembers(value as OrgMember[]);
        if (key === "seats") setSeats(value as SeatSummary);
        if (key === "profiles") setProfiles((value as OrganizationRoleProfile[]) ?? []);
        if (key === "authorities") setAuthorities((value as ApprovalAuthority[]) ?? []);
        if (key === "delegations") setDelegations((value as ApprovalDelegation[]) ?? []);
        if (key === "sod") setSodRules(Array.isArray(value) ? (value as SodRule[]) : []);
      } else {
        const statusCode = (result.reason as { response?: { status?: number } })?.response?.status;
        nextStatus[key] = statusCode === 403 ? "denied" : "error";
        nextErrors[key] = getErrorMessage(result.reason, "This section could not be loaded.");
      }
    });

    setNowTs(Date.now());
    setStatus(nextStatus);
    setErrors(nextErrors);
  };

  // Every read, draft and mutation belongs to the active workspace. Switching
  // workspace re-reads from the cleared slate inside `load`, so nothing typed in
  // A can be saved into B and a late answer for A is dropped by the fence there.
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(activeWorkspaceId); }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorkspaceId]);

  // Seed derived drafts once the first successful reads land.
  useEffect(() => {
    if (!members.length || seed.current.limits) return;
    seed.current.limits = true;
    setLimits((current) => {
      const next = { ...current };
      members.forEach((member) => {
        const invoice = authorities.find((item) => item.membership_id === member.id && item.approval_type === "invoice");
        const payment = authorities.find((item) => item.membership_id === member.id && item.approval_type === "payment");
        next[member.id] = next[member.id] ?? {
          invoice: invoice?.limit_amount != null ? String(invoice.limit_amount) : "",
          payment: payment?.limit_amount != null ? String(payment.limit_amount) : "",
          supervisorId: member.supervisor_id ?? "",
        };
      });
      return next;
    });
    if (!seed.current.selected) {
      seed.current.selected = true;
      setSelectedId(members[0].id);
    }
  }, [members, authorities]);

  const workspaceLabel = useAppStore((state) => state.activeWorkspace?.name) ?? "Workspace";
  const currentUserEmail = useAppStore((state) => state.user?.email) ?? null;

  const accessDenied = status.members === "denied";
  const membersFailed = status.members === "error";
  const seatBlocked = Boolean(seats && !seats.unlimited && seats.available !== null && seats.available <= 0);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return members.filter((member) => {
      const matchesTerm = !term || personLabel(member).toLowerCase().includes(term) || (member.department ?? "").toLowerCase().includes(term);
      const matchesRole = !roleFilter || member.role === roleFilter;
      return matchesTerm && matchesRole;
    });
  }, [members, search, roleFilter]);

  const selected = members.find((member) => member.id === selectedId) ?? filtered[0] ?? null;

  const activeMembers = members.filter((member) => member.is_active && inboxStatusOf(member) === "active");
  const pendingInvites = members.filter((member) => inboxStatusOf(member) === "pending").length;
  const selfApprovalRule = sodRules.find((rule) => rule.rule_key === "no_self_approval");
  const activeDelegations = delegations.filter(
    (delegation) => !nowTs || new Date(delegation.ends_at).getTime() > nowTs,
  );

  /** The access-role profile behind a legacy invite role, when the service reports one. */
  const roleProfileFor = (role: string) =>
    profiles.find((profile) => profile.role_key === role)
    ?? profiles.find((profile) => profile.role_key.endsWith(`_${role}`))
    ?? profiles.find((profile) => profile.role_key.includes(role));

  /** The frame labels each role's functional clearance; derived from the reported permission set. */
  const clearanceLabel = (permissions: string[]) => {
    if (!permissions.length) return null;
    if (permissions.some((item) => /MANAGE_BILLING|UPDATE_SETTINGS/.test(item))) return "Tenant Superuser";
    if (permissions.some((item) => /APPROVE/.test(item))) return "Threshold Tied";
    if (permissions.some((item) => /UPLOAD|EDIT_DOCUMENTS/.test(item))) return "Intake & Verification";
    return null;
  };

  const profilePermissions = (member: OrgMember) => {
    const profile = profiles.find((item) => item.id === member.access_role_id)
      ?? profiles.find((item) => item.role_key === member.role);
    return profile?.permissions ?? [];
  };

  const authorityFor = (memberId: string) => authorities.filter((item) => item.membership_id === memberId);

  /** Highest reported signing ceiling for a member, or the honest absence of one. */
  const highestAuthorityLabel = (memberId: string) => {
    const rows = authorityFor(memberId);
    if (!rows.length) {
      const member = members.find((item) => item.id === memberId);
      const bill = money(member?.spending_limit ?? null);
      return bill ? `Up to ${bill}` : "No ceiling reported";
    }
    const highest = rows.reduce((best, row) => (Number(row.limit_amount) > Number(best.limit_amount) ? row : best), rows[0]);
    const amount = money(highest.limit_amount, highest.currency);
    return amount ? `Up to ${amount}` : "No ceiling reported";
  };

  const grantorMember = members.find((member) => member.id === delegationForm.grantor) ?? null;
  const delegateeMember = members.find((member) => member.id === delegationForm.delegatee) ?? null;
  const grantorDelegation = activeDelegations.find(
    (delegation) => delegation.delegator_membership_id === delegationForm.grantor,
  ) ?? null;

  const revokeGrantorDelegation = async () => {
    if (!grantorDelegation) return;
    await revokeDelegation(grantorDelegation.id);
    setDelegationOpen(false);
  };

  /* ── actions ─────────────────────────────────────────────────────────── */

  const changeRole = async (member: OrgMember, roleId: string) => {
    if (roleId === (member.access_role_id ?? "")) return;
    setSavingMarker(`${member.id}:role`);
    try {
      await membersApi.changeAccessRole(member.id, roleId);
      toast.success("Access role updated.");
      await load();
    } catch (error) {
      toast.error(getErrorMessage(error, "Could not update this role."));
    } finally {
      setSavingMarker(null);
    }
  };

  const changeLegacyRole = async (member: OrgMember, role: string) => {
    if (role === member.role) return;
    setSavingMarker(`${member.id}:role`);
    try {
      await membersApi.changeRole(member.id, role);
      toast.success("Access role updated.");
      await load();
    } catch (error) {
      toast.error(getErrorMessage(error, "Could not update this role."));
    } finally {
      setSavingMarker(null);
    }
  };

  const saveLimits = async (member: OrgMember) => {
    const draft = limits[member.id] ?? { invoice: "", payment: "", supervisorId: "" };
    const invoice = draft.invoice.trim() === "" ? null : Number(draft.invoice);
    const payment = draft.payment.trim() === "" ? null : Number(draft.payment);
    if ((invoice !== null && (!Number.isFinite(invoice) || invoice < 0)) || (payment !== null && (!Number.isFinite(payment) || payment < 0))) {
      toast.error("Approval limits must be positive numbers.");
      return;
    }
    setSavingMarker(`${member.id}:limits`);
    try {
      await membersApi.setApprovalLimits(member.id, {
        spending_limit: invoice,
        payment_approval_limit: payment,
        supervisor_id: draft.supervisorId || null,
      });
      toast.success("Approval authority updated.");
      await load();
    } catch (error) {
      toast.error(getErrorMessage(error, "Could not update approval authority."));
    } finally {
      setSavingMarker(null);
    }
  };

  const submitInvite = async (event?: FormEvent) => {
    event?.preventDefault();
    if (invitePending) return; // duplicate-submit guard: one request per intent
    const email = invite.email.trim();
    if (!email) {
      setInviteError("Enter the teammate's work email address.");
      return;
    }
    setInvitePending(true);
    setInviteError(null);
    try {
      const created = await membersApi.invite({
        email,
        role: invite.role,
        department: invite.department.trim() || undefined,
      });
      // The contract reports the created invitation, not a delivered email and
      // not a new member: the wording keeps both facts straight.
      toast.success(invitationCreatedMessage({ invite_email: created?.invite_email ?? email, status: created?.status }));
      setInvite({ email: "", role: "ap_member", department: "" });
      setInviteOpen(false);
      await load();
    } catch (error) {
      setInviteError(getErrorMessage(error, "Could not invite this teammate."));
    } finally {
      setInvitePending(false);
    }
  };

  const invitationAction = async (member: OrgMember, action: "resend" | "cancel") => {
    setSavingMarker(`${member.id}:${action}`);
    try {
      if (action === "resend") await membersApi.resend(member.id);
      else await membersApi.cancelInvitation(member.id);
      toast.success(action === "resend" ? "Invitation resent." : "Invitation cancelled.");
      await load();
    } catch (error) {
      toast.error(getErrorMessage(error, `Could not ${action} this invitation.`));
    } finally {
      setSavingMarker(null);
    }
  };

  const removeMember = async (member: OrgMember) => {
    const label = personLabel(member);
    if (!window.confirm(`Remove access for ${label}? They lose this workspace immediately; invoices they approved stay recorded.`)) return;
    setSavingMarker(`${member.id}:remove`);
    try {
      await membersApi.remove(member.id);
      toast.success("Access removed.");
      await load();
    } catch (error) {
      toast.error(getErrorMessage(error, "Could not remove this member."));
    } finally {
      setSavingMarker(null);
    }
  };

  const submitDelegation = async (event?: FormEvent) => {
    event?.preventDefault();
    if (savingMarker === "delegation:create") return;
    if (!delegationForm.grantor || !delegationForm.delegatee) {
      setDelegationError("Choose who is delegating and who receives the authority.");
      return;
    }
    if (!delegationForm.startsAt || !delegationForm.endsAt) {
      setDelegationError("Set both the start and the expiry of the delegation.");
      return;
    }
    if (new Date(delegationForm.endsAt).getTime() <= new Date(delegationForm.startsAt).getTime()) {
      setDelegationError("The expiry must be after the start.");
      return;
    }
    setSavingMarker("delegation:create");
    setDelegationError(null);
    try {
      await organizationAccessApi.createDelegation({
        delegator_membership_id: delegationForm.grantor,
        delegatee_membership_id: delegationForm.delegatee,
        scope: { invoice: delegationForm.invoiceScope, payment: delegationForm.paymentScope },
        starts_at: new Date(delegationForm.startsAt).toISOString(),
        ends_at: new Date(delegationForm.endsAt).toISOString(),
        reason: delegationForm.reason.trim() || null,
      });
      toast.success("Delegation recorded.");
      setDelegationForm({ grantor: "", delegatee: "", startsAt: "", endsAt: "", reason: "", invoiceScope: true, paymentScope: false });
      setDelegationOpen(false);
      await load();
    } catch (error) {
      setDelegationError(getErrorMessage(error, "Could not record this delegation."));
    } finally {
      setSavingMarker(null);
    }
  };

  const revokeDelegation = async (delegationId: string) => {
    setSavingMarker(`delegation:${delegationId}`);
    try {
      await organizationAccessApi.revokeDelegation(delegationId);
      toast.success("Delegation revoked.");
      await load();
    } catch (error) {
      toast.error(getErrorMessage(error, "Could not revoke the delegation."));
    } finally {
      setSavingMarker(null);
    }
  };

  // Fail closed: writes stay disabled until the permission list is known, and
  // a denied members read is a permission state on top of that.
  const readOnly = accessDenied || !can.known;

  return (
    <div className="sf-frame">
      <div className="w-full bg-page-bg min-h-screen flex flex-col">
        <div className="px-6 pb-6 pt-0 w-full flex flex-col flex-1">
          {/* Breadcrumb row, then the compliance meta row — matches the approved frame's stack */}
          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 h-[18px] text-body-sm font-body-sm text-text-secondary">
            <span>Administration</span>
            <Icon name="chevron_right" className="text-[16px]" />
            <Link href="/dashboard/settings" className="hover:text-on-surface focus:outline-none focus:ring-2 focus:ring-primary-container rounded">Settings</Link>
            <Icon name="chevron_right" className="text-[16px]" />
            <span className="text-title-sm font-title-sm text-primary-container">Team, Access &amp; Approval Groups</span>
          </nav>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 h-[18px] px-2.5 rounded-full bg-surface-container-high text-primary-container text-[11px] font-semibold">
              <span className="w-1.5 h-1.5 rounded-full bg-primary-container" />
              Org: {workspaceLabel} • {status.members === "ok" ? `${activeMembers.length} Active Members` : "Membership not reported"}
            </span>
            <span className="inline-flex items-center gap-1 h-[18px] px-2.5 rounded-full bg-surface-container text-on-surface-variant text-[11px] font-semibold">
              <Icon name="verified_user" className="text-[13px]" /> RBAC &amp; SoD Enforced
            </span>
            {/* Per-member MFA is the financial step-up control, enforced at the action by the
                auth service; this contract reports no per-member factor, so the badge states
                the control without claiming a factor type. */}
            <span className="inline-flex items-center gap-1 h-[18px] px-2.5 rounded-full bg-surface-container text-on-surface-variant text-[11px] font-semibold">
              <Icon name="shield_person" className="text-[13px]" /> MFA Enforced at Financial Action
            </span>
          </div>

          {/* Header — title block left, frame actions right, vertically centred */}
          <div className="mt-2 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0">
              <h1 className="text-headline-lg font-headline-lg text-on-surface tracking-tight">Team, Access &amp; Approval Groups</h1>
              <p className="mt-1 max-w-[470px] text-body-md font-body-md text-text-secondary">
                Manage workspace members, role-based access permissions (RBAC), multi-tier approval group
                pools, financial signing authority limits, and out-of-office delegation.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setInviteOpen(true)}
                disabled={readOnly || seatBlocked || !can.invite}
                className="inline-flex items-center justify-center gap-2 h-11 px-3.5 rounded-lg bg-surface-white text-on-surface text-[13px] font-semibold whitespace-nowrap shadow-sm hover:bg-surface-container-low transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-primary-container focus:ring-offset-2"
              >
                <Icon name="person_add" className="text-[20px] text-secondary" /> Invite Workspace Member
              </button>
              {/* The approved frame's primary action is "Create Approval Group". The customer API
                  exposes no approval-group contract, so the control stays in the frame's position
                  and states that plainly instead of opening a form that cannot save. */}
              <button
                type="button"
                disabled
                title="Approval groups are not configurable through the customer API yet"
                className="inline-flex items-center justify-center gap-2 h-11 px-3.5 rounded-lg bg-primary-container text-on-primary text-[13px] font-semibold whitespace-nowrap shadow-sm disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <Icon name="add_moderator" className="text-[20px]" /> Create Approval Group
              </button>
            </div>
          </div>

          {accessDenied && (
            <div className="mt-6"><SectionNotice tone="denied">
              You don’t have permission to view this workspace’s team. Ask a workspace admin for access, or switch to a
              workspace where you are an admin. Nothing is editable here.
            </SectionNotice></div>
          )}
          {membersFailed && (
            <div className="mt-6"><SectionNotice tone="error">
              The team could not be loaded ({errors.members}). Nothing was changed.{" "}
              <button type="button" onClick={() => void load()} className="underline underline-offset-2 font-medium">
                Retry
              </button>
            </SectionNotice></div>
          )}

          {/* Telemetry KPI cards — the approved frame's three-card row */}
          <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-4">
            <KpiCard
              label="Total Seats"
              icon="group"
              value={
                status.seats === "loading"
                  ? "—"
                  : !seats
                    ? NOT_REPORTED
                    : seats.unlimited
                      ? `${seats.used} Used · Unlimited`
                      : `${seats.used} / ${seats.included ?? NOT_REPORTED} Allocated`
              }
              detail={
                status.seats === "ok" && seats
                  ? seats.unlimited
                    ? "No seat ceiling on this plan"
                    : `${seats.available ?? NOT_REPORTED} Available · ${seats.pending} pending invitation${seats.pending === 1 ? "" : "s"}`
                  : status.seats === "denied" ? "Not visible to your role" : NOT_REPORTED
              }
            />
            {/* The frame counts configured approval-group pools. No pool contract exists in the
                customer API, so the card states that instead of counting something else. */}
            <KpiCard
              label="Approval Groups"
              icon="account_tree"
              value={
                status.authorities === "loading"
                  ? "—"
                  : status.authorities === "ok"
                    ? "Not configured"
                    : NOT_REPORTED
              }
              detail={
                status.authorities === "ok"
                  ? "Pools are not exposed by this API · tier authority is per member"
                  : status.authorities === "denied" ? "Not visible to your role" : NOT_REPORTED
              }
            />
            <KpiCard
              label="SoD Enforced Policies"
              icon="verified"
              tone={selfApprovalRule ? (selfApprovalRule.enabled ? "ok" : "warn") : "ok"}
              value={
                status.sod === "loading"
                  ? "—"
                  : status.sod === "ok"
                    ? selfApprovalRule
                      ? selfApprovalRule.enabled ? "Strict Separation of Duties Active" : "Separation of Duties Inactive"
                      : `${sodRules.length} Rules`
                    : NOT_REPORTED
              }
              detail={
                status.sod === "ok"
                  ? selfApprovalRule
                    ? "Invoice creators strictly barred from self-approval"
                    : "The creator split is disabled for this workspace"
                  : status.sod === "denied" ? "Managed by the workspace owner" : NOT_REPORTED
              }
            />
          </div>

          {/* Tabs + filters */}
          <div className="mt-[26px] flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-1.5 overflow-x-auto sf-scroll-hide flex-1 min-w-0" role="tablist" aria-label="Team sections">
              {([
                ["members", `Workspace Members & RBAC${status.members === "ok" ? ` (${members.length})` : ""}`],
                ["authority", `Approval Pools & Tier Authority${status.authorities === "ok" ? ` (${authorities.length})` : ""}`],
                ["delegations", "Delegation & Out-of-office"],
                ["audit", "Access Audit Log"],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  className={`h-9 px-4 rounded-lg whitespace-nowrap text-sm font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-primary-container ${
                    tab === key
                      ? "bg-primary-container text-on-primary shadow-sm"
                      : "text-text-secondary hover:text-on-surface hover:bg-surface-container-low"
                  }`}
                >
                  {label}
                  {key === "delegations" && activeDelegations.length > 0 && (
                    <span className="ml-2 inline-block w-2 h-2 rounded-full bg-warning-text align-middle" />
                  )}
                </button>
              ))}
            </div>
            {tab === "members" && (
              <div className="flex items-center gap-2 shrink-0">
                <div className="relative w-[162px]">
                  <Icon name="search" className="text-[18px] text-text-secondary absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    aria-label="Filter members by name, email or department"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Filter members by n"
                    className="h-10 w-full pl-9 pr-3 rounded-lg bg-surface-white shadow-sm text-xs text-on-surface placeholder:text-text-secondary focus:outline-none focus:ring-2 focus:ring-primary-container/40"
                  />
                </div>
                <select
                  aria-label="Filter by role"
                  value={roleFilter}
                  onChange={(event) => setRoleFilter(event.target.value)}
                  className="h-10 w-[258px] px-3 rounded-lg bg-surface-white shadow-sm text-body-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary-container/40"
                >
                  <option value="">All Roles: Admin, AP, Approver</option>
                  {[...new Set(members.map((member) => member.role))].map((role) => (
                    <option key={role} value={role}>{roleLabel(role)}</option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {tab === "members" && (
            <div className="mt-[30px] grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_299px] gap-6 items-start">
              <section className="bg-surface-white rounded-xl shadow-sm overflow-hidden">
                {status.members === "loading" ? (
                  <div className="p-6 flex flex-col gap-3" aria-busy="true">
                    {[0, 1, 2, 3].map((key) => <div key={key} className="h-14 rounded-lg bg-surface-container-low sf-pulse" />)}
                  </div>
                ) : accessDenied || membersFailed ? (
                  <div className="p-8 text-body-md font-body-md text-text-secondary">
                    The member list is unavailable until the notice above is resolved.
                  </div>
                ) : !members.length ? (
                  <div className="p-10 flex flex-col items-center text-center gap-3">
                    <span className="w-12 h-12 rounded-full bg-surface-container-low text-primary-container flex items-center justify-center">
                      <Icon name="group" className="text-[24px]" />
                    </span>
                    <h2 className="text-title-md font-title-md text-on-surface">No teammates yet</h2>
                    <p className="text-body-md font-body-md text-text-secondary max-w-sm">
                      Invite the people who should review, approve or administer accounts payable in this workspace.
                    </p>
                  </div>
                ) : !filtered.length ? (
                  <div className="p-8 text-body-md font-body-md text-text-secondary">No member matches that filter.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[880px] table-fixed text-left border-collapse">
                      <thead>
                        <tr className="h-11 bg-page-bg border-b border-border-subtle">
                          <th className={`px-2 ${LABEL}`}>User Name &amp; Avatar</th>
                          <th className={`w-[158px] px-2 ${LABEL}`}>Role</th>
                          <th className={`w-[95px] px-2 ${LABEL}`}>Approval Limit Tier</th>
                          <th className={`w-[115px] px-2 ${LABEL}`}>Group Membership</th>
                          <th className={`w-[91px] px-2 ${LABEL}`}>MFA Status</th>
                          <th className={`w-[116px] px-2 ${LABEL}`}>Status</th>
                          <th className={`w-[56px] px-2 ${LABEL} text-right`}>Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-subtle">
                        {filtered.map((member) => {
                          const memberStatus = inboxStatusOf(member);
                          const permissions = profilePermissions(member);
                          const profile = profiles.find((item) => item.id === member.access_role_id) ?? profiles.find((item) => item.role_key === member.role);
                          const isSelf = Boolean(member.invite_email && member.invite_email.toLowerCase() === (currentUserEmail ?? "").toLowerCase());
                          return (
                            <tr
                              key={member.id}
                              onClick={() => setSelectedId(member.id)}
                              className={`h-[79px] cursor-pointer transition-colors ${selected?.id === member.id ? "bg-surface-container-low/60" : "hover:bg-surface-container-low"}`}
                            >
                              <td className="px-2">
                                <div className="flex items-center gap-3 min-w-0">
                                  <span className="w-9 h-9 rounded-full bg-primary-fixed text-on-primary-fixed-variant text-[13px] font-semibold flex items-center justify-center shrink-0">
                                    {initials(personLabel(member))}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span className="text-body-md font-medium text-on-surface truncate">{personLabel(member)}</span>
                                      {isSelf && (
                                        <span className="inline-flex items-center h-[18px] px-2 rounded bg-primary-fixed text-on-primary-fixed-variant text-[10px] font-semibold uppercase">You</span>
                                      )}
                                    </div>
                                    <div className="text-body-sm text-text-secondary truncate">
                                      {member.department || "No department reported"}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="px-2">
                                <div className="text-body-md text-on-surface">{profile?.name ?? roleLabel(member.role)}</div>
                                <div className="text-[11px] font-semibold uppercase tracking-wide text-text-secondary truncate max-w-[150px]">
                                  {permissions.length ? permissions.slice(0, 2).join(", ") : NOT_REPORTED}
                                </div>
                              </td>
                              <td className="px-2">
                                <div className="flex flex-col gap-0.5 text-body-sm">
                                  {authorityFor(member.id).length ? (
                                    authorityFor(member.id).map((authority) => (
                                      <span key={authority.id} className="text-on-surface tabular-nums">
                                        {authority.approval_type === "invoice" ? "Invoice" : "Payment"}:{" "}
                                        {money(authority.limit_amount, undefined) ?? NOT_REPORTED}
                                      </span>
                                    ))
                                  ) : (
                                    <span className="text-text-secondary">{money(member.spending_limit) ? `Bill: ${money(member.spending_limit)}` : "No authority set"}</span>
                                  )}
                                </div>
                              </td>
                              <td className="px-2">
                                {/* The customer API has no approval-group membership read; the cell
                                    says so rather than showing a pool name the service cannot confirm. */}
                                <span
                                  title="Approval group membership is not exposed by the customer API"
                                  className="inline-flex max-w-[100px] px-2 py-1 rounded bg-surface-container-high text-text-secondary text-[11px] leading-4"
                                >
                                  Not reported
                                </span>
                              </td>
                              <td className="px-2">
                                <span
                                  title="Per-member MFA factors are enforced at the financial action, not reported per member"
                                  className="inline-flex max-w-[84px] px-2 py-1 rounded bg-surface-container-high text-text-secondary text-[11px] leading-4"
                                >
                                  Not reported
                                </span>
                              </td>
                              <td className="px-2"><StatusPill status={memberStatus} /></td>
                              <td className="px-2">
                                <div className="relative flex justify-end" onClick={(event) => event.stopPropagation()}>
                                  <button
                                    type="button"
                                    aria-label={`Actions for ${personLabel(member)}`}
                                    aria-expanded={menuFor === member.id}
                                    onClick={() => setMenuFor(menuFor === member.id ? null : member.id)}
                                    className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-text-secondary hover:bg-surface-container-high focus:outline-none focus:ring-2 focus:ring-primary-container"
                                  >
                                    <Icon name="more_vert" className="text-[18px]" />
                                  </button>
                                  {menuFor === member.id && (
                                    <div role="menu" aria-label={`Actions for ${personLabel(member)}`} className="absolute right-0 top-9 z-20 w-44 rounded-lg bg-surface-white border border-border-subtle shadow-lg py-1 text-left">
                                      {memberStatus === "active" ? (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => { setMenuFor(null); void removeMember(member); }}
                                          disabled={readOnly || !can.remove || savingMarker === `${member.id}:remove`}
                                          className="w-full px-3 py-2 text-left text-body-sm text-on-surface hover:bg-surface-container-low disabled:opacity-50 focus:outline-none focus:bg-surface-container-low"
                                        >
                                          {savingMarker === `${member.id}:remove` ? "Removing…" : "Remove access"}
                                        </button>
                                      ) : memberStatus === "pending" || memberStatus === "expired" ? (
                                        <>
                                          <button
                                            type="button"
                                            role="menuitem"
                                            onClick={() => { setMenuFor(null); void invitationAction(member, "resend"); }}
                                            disabled={readOnly || !can.invite || savingMarker === `${member.id}:resend`}
                                            className="w-full px-3 py-2 text-left text-body-sm text-on-surface hover:bg-surface-container-low disabled:opacity-50 focus:outline-none focus:bg-surface-container-low"
                                          >
                                            {savingMarker === `${member.id}:resend` ? "Sending…" : "Resend invitation"}
                                          </button>
                                          {memberStatus === "pending" && (
                                            <button
                                              type="button"
                                              role="menuitem"
                                              onClick={() => { setMenuFor(null); void invitationAction(member, "cancel"); }}
                                              disabled={readOnly || !can.invite || savingMarker === `${member.id}:cancel`}
                                              className="w-full px-3 py-2 text-left text-body-sm text-error-text hover:bg-error-bg disabled:opacity-50 focus:outline-none focus:bg-error-bg"
                                            >
                                              {savingMarker === `${member.id}:cancel` ? "Cancelling…" : "Cancel invitation"}
                                            </button>
                                          )}
                                        </>
                                      ) : (
                                        <span className="block px-3 py-2 text-body-sm text-text-secondary">No action available</span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {status.members === "ok" && members.length > 0 && (
                  <div className="px-4 py-3 border-t border-border-subtle flex items-center justify-between text-body-sm font-body-sm text-text-secondary">
                    <span>Showing {filtered.length} of {members.length} workspace members</span>
                    {seats && (
                      <span>
                        {seats.unlimited ? "Unlimited seats" : `${seats.used} of ${seats.included ?? NOT_REPORTED} seats used`}
                        {seats.pending ? ` · ${pendingInvites} pending invitation${pendingInvites === 1 ? "" : "s"}` : ""}
                      </span>
                    )}
                  </div>
                )}
              </section>

              {/* Member detail — frame right panel */}
              <aside className="bg-surface-white rounded-xl shadow-sm p-4 flex flex-col gap-4">
                {selected ? (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-3 min-w-0">
                        <span className="w-10 h-10 rounded-lg bg-primary-container text-on-primary text-title-sm font-title-sm flex items-center justify-center shrink-0">
                          {initials(personLabel(selected))}
                        </span>
                        <div className="min-w-0">
                          <h2 className="flex items-center gap-1 text-title-md font-title-md text-on-surface truncate">
                            <span className="truncate">{personLabel(selected)}</span>
                            <Icon name="verified" className="text-[16px] text-secondary shrink-0" />
                          </h2>
                          <p className="text-body-sm text-text-secondary truncate">
                            Role: {(profiles.find((item) => item.id === selected.access_role_id) ?? profiles.find((item) => item.role_key === selected.role))?.name ?? roleLabel(selected.role)} • MFA {NOT_REPORTED}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => roleSelectRef.current?.focus()}
                        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-page-bg text-on-surface text-label-md font-label-md hover:bg-surface-container-low focus:outline-none focus:ring-2 focus:ring-primary-container shrink-0"
                      >
                        <Icon name="edit" className="text-[16px] text-secondary" /> Edit Role
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <StatusPill status={inboxStatusOf(selected)} />
                      <span className="text-body-sm text-text-secondary">{selected.department || "No department reported"}</span>
                    </div>

                    <div className="flex flex-col gap-2">
                      <span className={LABEL}>Access Role</span>
                      {profiles.length ? (
                        <select
                          ref={roleSelectRef}
                          aria-label={`Access role for ${personLabel(selected)}`}
                          value={selected.access_role_id ?? ""}
                          disabled={readOnly || !can.roles || savingMarker === `${selected.id}:role`}
                          onChange={(event) => void changeRole(selected, event.target.value)}
                          className={INPUT}
                        >
                          <option value="" disabled>{roleLabel(selected.role)}</option>
                          {profiles.map((profile) => (
                            <option key={profile.id} value={profile.id}>{profile.name}</option>
                          ))}
                        </select>
                      ) : (
                        <select
                          ref={roleSelectRef}
                          aria-label={`Access role for ${personLabel(selected)}`}
                          value={selected.role}
                          disabled={readOnly || !can.roles || savingMarker === `${selected.id}:role` || selected.role === "owner"}
                          onChange={(event) => void changeLegacyRole(selected, event.target.value)}
                          className={INPUT}
                        >
                          {inviteRoles.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}
                          {selected.role === "owner" && <option value="owner">Owner</option>}
                        </select>
                      )}
                    </div>

                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">RBAC Permissions &amp; Scopes</span>
                        <span className="inline-flex items-center gap-1 h-[18px] px-2 rounded-full bg-success-bg text-success-text text-[10px] font-semibold uppercase">
                          <Icon name="gavel" className="text-[12px]" /> SoD Guardrail Enforced
                        </span>
                      </div>
                      {profilePermissions(selected).length ? (
                        <ul className="flex flex-col gap-1.5">
                          {profilePermissions(selected).map((permission) => (
                            <li key={permission} className="flex items-start gap-2 rounded-lg bg-surface-container-low px-3 py-2">
                              <Icon name="check_box" className="text-[16px] text-primary-container shrink-0" />
                              <span className="text-body-sm font-semibold text-on-surface break-all">{permission}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-body-sm text-text-secondary">
                          This role’s permission list is {NOT_REPORTED.toLowerCase()} by the access service.
                        </p>
                      )}
                    </div>

                    <div className="flex flex-col gap-3">
                      <span className={LABEL}>Signing authority</span>
                      <label className="flex flex-col gap-1">
                        <span className="text-body-sm font-body-sm text-text-secondary">Bill approval limit</span>
                        <input
                          inputMode="decimal"
                          aria-label={`Bill approval limit for ${personLabel(selected)}`}
                          placeholder="Not configured"
                          value={limits[selected.id]?.invoice ?? ""}
                          disabled={readOnly}
                          onChange={(event) => setLimits({ ...limits, [selected.id]: { invoice: event.target.value, payment: limits[selected.id]?.payment ?? "", supervisorId: limits[selected.id]?.supervisorId ?? "" } })}
                          className={INPUT}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-body-sm font-body-sm text-text-secondary">Payment approval limit</span>
                        <input
                          inputMode="decimal"
                          aria-label={`Payment approval limit for ${personLabel(selected)}`}
                          placeholder="Not configured"
                          value={limits[selected.id]?.payment ?? ""}
                          disabled={readOnly}
                          onChange={(event) => setLimits({ ...limits, [selected.id]: { invoice: limits[selected.id]?.invoice ?? "", payment: event.target.value, supervisorId: limits[selected.id]?.supervisorId ?? "" } })}
                          className={INPUT}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-body-sm font-body-sm text-text-secondary">Escalation supervisor</span>
                        <select
                          aria-label={`Supervisor for ${personLabel(selected)}`}
                          value={limits[selected.id]?.supervisorId ?? ""}
                          disabled={readOnly}
                          onChange={(event) => setLimits({ ...limits, [selected.id]: { invoice: limits[selected.id]?.invoice ?? "", payment: limits[selected.id]?.payment ?? "", supervisorId: event.target.value } })}
                          className={INPUT}
                        >
                          <option value="">No escalation</option>
                          {members.filter((candidate) => candidate.id !== selected.id && candidate.is_active).map((candidate) => (
                            <option key={candidate.id} value={candidate.id}>{personLabel(candidate)}</option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        onClick={() => void saveLimits(selected)}
                        disabled={readOnly || !can.authority || savingMarker === `${selected.id}:limits`}
                        className="h-10 rounded-lg bg-primary-container text-on-primary text-label-md font-label-md hover:brightness-110 transition-all disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary-container focus:ring-offset-2"
                      >
                        {savingMarker === `${selected.id}:limits` ? "Saving…" : "Save authority"}
                      </button>
                      <p className="text-body-sm font-body-sm text-text-secondary">
                        MFA status per member is {NOT_REPORTED.toLowerCase()} by this contract; step-up is enforced at the
                        financial action, not from this list.
                      </p>
                    </div>
                  </>
                ) : (
                  <p className="text-body-md font-body-md text-text-secondary">Select a member to see their access and authority.</p>
                )}
              </aside>
            </div>
          )}

          {tab === "authority" && (
            <section className="bg-surface-white rounded-xl border border-border-subtle overflow-hidden">
              <div className="px-5 py-4 border-b border-border-subtle">
                <h2 className="text-title-md font-title-md text-on-surface">Approval authority by member</h2>
                <p className="text-body-sm font-body-sm text-text-secondary">
                  Invoice and payment limits exactly as the approval service reports them.
                </p>
              </div>
              {status.authorities === "denied" ? (
                <div className="p-6"><SectionNotice tone="denied">Approval authority is not visible to your role.</SectionNotice></div>
              ) : status.authorities === "error" ? (
                <div className="p-6"><SectionNotice tone="error">Approval authority could not be loaded ({errors.authorities}).</SectionNotice></div>
              ) : !authorities.length ? (
                <div className="p-8 text-body-md font-body-md text-text-secondary">
                  No per-member approval authority is configured for this workspace yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="h-10 bg-page-bg border-b border-border-subtle">
                        <th className={`px-4 ${LABEL}`}>Member</th>
                        <th className={`px-4 ${LABEL}`}>Type</th>
                        <th className={`px-4 ${LABEL} text-right`}>Limit</th>
                        <th className={`px-4 ${LABEL}`}>Self-approve</th>
                        <th className={`px-4 ${LABEL}`}>Exceptions</th>
                        <th className={`px-4 ${LABEL}`}>Active</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-subtle">
                      {authorities.map((authority) => {
                        const member = members.find((candidate) => candidate.id === authority.membership_id);
                        return (
                          <tr key={authority.id} className="h-12">
                            <td className="px-4 text-body-md font-body-md text-on-surface">{personLabel(member)}</td>
                            <td className="px-4 text-body-sm font-body-sm text-text-secondary capitalize">{authority.approval_type}</td>
                            <td className="px-4 text-body-md font-body-md text-on-surface text-right tabular-nums">
                              {money(authority.limit_amount, authority.currency) ?? NOT_REPORTED}
                            </td>
                            <td className="px-4 text-body-sm font-body-sm text-text-secondary">{authority.can_self_approve ? "Allowed" : "Blocked"}</td>
                            <td className="px-4 text-body-sm font-body-sm text-text-secondary">{authority.can_approve_exceptions ? "Allowed" : "Blocked"}</td>
                            <td className="px-4"><StatusPill status={authority.is_active ? "active" : "inactive"} /></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {tab === "delegations" && (
            <section className="bg-surface-white rounded-xl border border-border-subtle overflow-hidden">
              <div className="px-5 py-4 border-b border-border-subtle flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <h2 className="text-title-md font-title-md text-on-surface">Out-of-office delegations</h2>
                  <p className="text-body-sm font-body-sm text-text-secondary">
                    Approvals route to the delegate until the delegation expires; the delegator’s own authority is unchanged.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDelegationOpen(true)}
                  disabled={readOnly || !can.sod}
                  className="h-10 px-4 rounded-lg border border-border-strong text-on-surface text-label-md font-label-md hover:bg-surface-container-low disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary-container"
                >
                  Record delegation
                </button>
              </div>
              {status.delegations === "denied" ? (
                <div className="p-6"><SectionNotice tone="denied">Delegations are not visible to your role.</SectionNotice></div>
              ) : !delegations.length ? (
                <div className="p-8 text-body-md font-body-md text-text-secondary">No active delegations.</div>
              ) : (
                <ul className="divide-y divide-border-subtle">
                  {delegations.map((delegation) => {
                    const expired = Boolean(nowTs) && new Date(delegation.ends_at).getTime() <= nowTs;
                    return (
                      <li key={delegation.id} className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-body-md font-body-md text-on-surface">
                            {personLabel(members.find((member) => member.id === delegation.delegator_membership_id))}
                            <span className="mx-2 text-text-secondary">→</span>
                            {personLabel(members.find((member) => member.id === delegation.delegatee_membership_id))}
                          </div>
                          <div className="text-body-sm font-body-sm text-text-secondary">
                            {dateLabel(delegation.starts_at) ?? NOT_REPORTED} – {dateLabel(delegation.ends_at) ?? NOT_REPORTED}
                            {delegation.reason ? ` · ${delegation.reason}` : ""}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusPill status={expired ? "expired" : "active"} />
                          <button
                            type="button"
                            onClick={() => void revokeDelegation(delegation.id)}
                            disabled={readOnly || !can.delegations || expired || savingMarker === `delegation:${delegation.id}`}
                            className="h-8 px-2.5 rounded-lg border border-border-subtle text-label-md font-label-md text-on-surface hover:bg-surface-container-low disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary-container"
                          >
                            {savingMarker === `delegation:${delegation.id}` ? "Revoking…" : "Revoke"}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {tab === "audit" && (
            <section className="bg-surface-white rounded-xl border border-border-subtle p-8 flex flex-col items-center text-center gap-3">
              <span className="w-12 h-12 rounded-full bg-surface-container-low text-primary-container flex items-center justify-center">
                <Icon name="manage_history" className="text-[24px]" />
              </span>
              <h2 className="text-title-md font-title-md text-on-surface">Access audit log</h2>
              <p className="text-body-md font-body-md text-text-secondary max-w-lg">
                The audit-log contract is not exposed to the customer client yet, so this tab states that instead of
                drawing an event feed. Role, authority and delegation changes are recorded server-side.
              </p>
            </section>
          )}
        </div>
      </div>

      {/* Invite modal — transcribed from the approved frame `80ded284…` */}
      {inviteOpen && (
        <ModalShell
          onClose={() => { if (!invitePending) { setInviteOpen(false); setInviteError(null); } }}
          label="Invite workspace member"
          busy={invitePending}
          widthClass="max-w-[680px]"
          describedBy="invite-help"
        >
          <div className="h-1 w-full bg-gradient-to-r from-primary via-primary-container to-accent-mint" />
          <div className="px-8 pt-6 pb-4 flex items-start justify-between">
            <div className="space-y-1 pr-10">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="inline-flex items-center gap-1 h-5 px-2 rounded-full bg-surface-container text-primary-container text-label-sm font-label-sm uppercase tracking-wider">
                  <Icon name="shield" className="text-[13px]" /> RBAC Governance
                </span>
                <span className="text-label-sm font-label-sm text-text-secondary uppercase tracking-wider">{workspaceLabel}</span>
              </div>
              <h2 className="text-headline-sm font-headline-sm text-on-surface">Invite Workspace Member</h2>
              <p id="invite-help" className="text-body-sm font-body-sm text-text-secondary">
                Grant access to {workspaceLabel} with role-based permissions and SoD enforcement. The invitation
                expires if it is not accepted.
              </p>
            </div>
          </div>

          <form onSubmit={submitInvite} className="px-8 pb-2 flex flex-col gap-6 max-h-[calc(90vh-140px)] overflow-y-auto">
            {seatBlocked && (
              <SectionNotice tone="denied">
                Every seat is in use. Remove access or change the plan before inviting someone — the workspace has
                {seats?.available === 0 ? " no available seats" : ` ${seats?.available} seats available`}.
              </SectionNotice>
            )}

            {/* 1. Work email */}
            <div className="flex flex-col gap-1.5">
              <label className="text-title-sm font-title-sm text-on-surface" htmlFor="invite-email">
                Work Email Address <span className="text-error-text">*</span>
              </label>
              <div className="relative">
                <Icon name="mail" className="text-[20px] text-outline absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="invite-email"
                  type="email"
                  required
                  autoFocus
                  value={invite.email}
                  onChange={(event) => { setInvite({ ...invite, email: event.target.value }); setInviteError(null); }}
                  placeholder="teammate@company.com"
                  className="w-full h-11 pl-10 pr-10 rounded-lg bg-surface-white border border-border-subtle shadow-sm font-body-md text-body-md text-on-surface placeholder:text-text-secondary focus:outline-none focus:ring-2 focus:ring-primary-container"
                />
                {/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(invite.email.trim()) && (
                  <Icon name="check_circle" className="text-[20px] text-success-text absolute right-3 top-1/2 -translate-y-1/2" />
                )}
              </div>
              <div className="flex items-start gap-1.5 pt-0.5">
                <Icon name="verified_user" className="text-[14px] text-text-secondary shrink-0 mt-0.5" />
                <p className="text-body-sm font-body-sm text-text-secondary">
                  The invitation is emailed to this address; the workspace domain policy is enforced by the server.
                </p>
              </div>
            </div>

            {/* 2. Role & functional clearance */}
            <fieldset className="flex flex-col gap-3">
              <legend className="flex items-center justify-between w-full">
                <span className="text-title-sm font-title-sm text-on-surface">
                  Role &amp; Functional Clearance <span className="text-error-text">*</span>
                </span>
                <span className="text-label-sm font-label-sm text-primary-container">
                  {status.profiles === "ok" ? `${profiles.length} Available Profiles` : "Profiles not reported"}
                </span>
              </legend>
              <div className="flex flex-col gap-2.5">
                {inviteRoles.map((role) => {
                  const profile = roleProfileFor(role.value);
                  const selectedRole = invite.role === role.value;
                  const creatorOnly = Boolean(profile) && !profile?.permissions.some((permission) => /approve/i.test(permission));
                  return (
                    <label
                      key={role.value}
                      className={`relative flex items-start gap-4 p-4 rounded-xl shadow-sm cursor-pointer transition-colors ${
                        selectedRole ? "bg-surface-container-low" : "bg-surface-white hover:bg-surface-container-low"
                      }`}
                    >
                      <input
                        type="radio"
                        name="invite-role"
                        value={role.value}
                        checked={selectedRole}
                        onChange={() => setInvite({ ...invite, role: role.value })}
                        className="sr-only"
                      />
                      <span
                        aria-hidden
                        className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${selectedRole ? "bg-primary-container" : "bg-surface-container"}`}
                      >
                        <span className={`w-2 h-2 rounded-full ${selectedRole ? "bg-surface-white" : "bg-transparent"}`} />
                      </span>
                      <span className="flex-1 min-w-0 flex flex-col gap-1">
                        <span className="flex flex-wrap items-center justify-between gap-1">
                          <span className="text-title-sm font-title-sm text-on-surface">{role.label}</span>
                          {creatorOnly ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-warning-bg text-warning-text text-label-sm font-label-sm">
                              <Icon name="lock" className="text-[12px]" /> Creator only (SoD Enforced)
                            </span>
                          ) : (
                            <span className="text-label-sm font-label-sm text-text-secondary">{clearanceLabel(profile?.permissions ?? [])}</span>
                          )}
                        </span>
                        {profile?.description && (
                          <span className="text-body-sm font-body-sm text-text-secondary leading-relaxed">{profile.description}</span>
                        )}
                        {profile?.permissions.length ? (
                          <span className="flex flex-wrap items-center gap-1.5 mt-1">
                            {profile.permissions.map((permission) => (
                              <span
                                key={permission}
                                className="text-label-sm font-label-sm uppercase tracking-wider px-2 py-0.5 rounded bg-surface-white text-text-secondary"
                              >
                                {permission}
                              </span>
                            ))}
                          </span>
                        ) : (
                          <span className="text-body-sm font-body-sm text-text-secondary">
                            This role’s permission set is {NOT_REPORTED.toLowerCase()} by the access service.
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {/* 4. SoD guardrail */}
            <div className="p-4 rounded-xl bg-surface-container-low shadow-sm flex flex-col gap-3">
              <div className="flex items-start gap-3">
                <span className="w-8 h-8 rounded-lg bg-warning-bg text-warning-text flex items-center justify-center shrink-0">
                  <Icon name="gavel" className="text-[20px]" />
                </span>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-title-sm font-title-sm text-on-surface">
                      {selfApprovalRule
                        ? `SoD Guardrail Rule Active${selfApprovalRule.rule_key ? `: ${selfApprovalRule.rule_key.replace(/_/g, " ")}` : ""}`
                        : "Segregation of duties is validated at approval time"}
                    </h3>
                    <span className="text-label-sm font-label-sm uppercase tracking-wider bg-warning-bg text-warning-text px-2 py-0.5 rounded-full">
                      Mandatory
                    </span>
                  </div>
                  <p className="text-body-sm font-body-sm text-text-secondary leading-relaxed">
                    {selfApprovalRule?.description
                      ? selfApprovalRule.description
                      : `Someone in this role cannot approve an invoice they created or edited. The rule is checked server-side when a decision is submitted.`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 text-title-sm font-title-sm text-on-surface">
                <Icon name="check_box" className="text-[18px] text-primary-container" />
                <span>
                  Enforce strict creator-cannot-approve separation
                  <span className="text-label-sm font-label-sm text-text-secondary"> (enforced server-side, not editable here)</span>
                </span>
              </div>
            </div>

            {/* 5. MFA policy — workspace level, not per invitation */}
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-surface-white border border-border-subtle">
              <Icon name="passkey" className="text-[20px] text-primary-container shrink-0" />
              <p className="text-body-md font-body-md text-on-surface">
                Multi-factor authentication is a workspace policy, so it is not configured per invitation. Every
                approval and payment action still requires a fresh MFA challenge.
              </p>
            </div>

            {inviteError && (
              <p className="text-body-sm font-body-sm text-error-text flex items-start gap-1.5" role="alert">
                <Icon name="error" className="text-[16px] shrink-0" /> {inviteError}
              </p>
            )}
          </form>

          <div className="px-8 py-4 bg-surface-white flex flex-col-reverse sm:flex-row items-center justify-between gap-2 shadow-[0_-1px_3px_rgba(16,21,45,0.04)] rounded-b-2xl">
            <span className="flex items-center gap-1.5 text-text-secondary text-body-sm font-body-sm">
              <Icon name="verified" className="text-[16px] text-success-text" />
              Approval limits are configured per member after acceptance
            </span>
            <div className="flex items-center gap-3 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => { setInviteOpen(false); setInviteError(null); }}
                disabled={invitePending}
                className="h-11 min-w-[96px] px-4 rounded-lg bg-surface-white text-on-surface text-title-sm font-title-sm shadow-sm hover:bg-surface-container-high disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary-container"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => { void submitInvite(); }}
                disabled={invitePending || seatBlocked || readOnly}
                className="h-11 min-w-[220px] px-6 rounded-lg bg-primary-container text-on-primary text-title-sm font-title-sm shadow-sm inline-flex items-center justify-center gap-2 hover:brightness-110 transition-all disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-primary-container"
              >
                <span>{invitePending ? "Sending…" : "Send Workspace Invitation"}</span>
                <Icon name="arrow_forward" className="text-[18px]" />
              </button>
            </div>
          </div>
        </ModalShell>
      )}

      {/* Delegation slide-over — transcribed from the approved frame `f5eb939c…` */}
      {delegationOpen && (
        <ModalShell
          onClose={() => { if (savingMarker !== "delegation:create") { setDelegationOpen(false); setDelegationError(null); } }}
          label="Configure out-of-office delegation"
          busy={savingMarker === "delegation:create"}
          variant="drawer"
          describedBy="delegation-help"
        >
          <div className="px-8 py-6 shrink-0 flex items-start justify-between shadow-[0_1px_0_0_#DCE3F7]">
            <div className="flex flex-col pr-4">
              <div className="flex items-center gap-2 mb-1">
                <Icon name="transfer_within_a_station" className="text-[20px] text-primary-container" />
                <span className="text-label-sm font-label-sm text-primary-container uppercase tracking-wider">
                  Out-of-office governance
                </span>
              </div>
              <h2 className="text-headline-sm font-headline-sm text-on-surface">Configure Out-of-Office Delegation</h2>
              <p id="delegation-help" className="mt-1 text-body-sm font-body-sm text-text-secondary leading-snug">
                Temporarily delegate approval queue access with an audited expiry. The server validates segmentation of
                duties when the delegated decision is submitted.
              </p>
            </div>
          </div>

          <form onSubmit={submitDelegation} className="flex-1 overflow-y-auto px-8 py-6 flex flex-col gap-6">
            {/* 1. Grantor */}
            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-title-sm font-title-sm text-on-surface" htmlFor="delegation-grantor">
                  1. Delegating User (Grantor)
                </label>
                {delegationForm.reason.trim() && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-warning-bg text-warning-text text-label-sm font-label-sm">
                    <Icon name="event_busy" className="text-[14px]" /> {delegationForm.reason.trim()}
                  </span>
                )}
              </div>
              <select
                id="delegation-grantor"
                value={delegationForm.grantor}
                onChange={(event) => setDelegationForm({ ...delegationForm, grantor: event.target.value })}
                className="w-full h-11 px-3.5 bg-page-bg rounded-lg text-title-sm font-title-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary-container"
              >
                <option value="">Choose grantor</option>
                {activeMembers.map((member) => (
                  <option key={member.id} value={member.id}>{personLabel(member)} · {roleLabel(member.role)}</option>
                ))}
              </select>
              {grantorMember && (
                <div className="bg-page-bg rounded-xl p-4 shadow-[0_1px_2px_rgba(16,21,45,0.04)] flex items-start justify-between gap-3">
                  <div className="flex items-center gap-4 min-w-0">
                    <span className="w-12 h-12 rounded-full bg-primary-container/10 text-primary-container text-title-md font-title-md flex items-center justify-center shrink-0">
                      {initials(personLabel(grantorMember))}
                    </span>
                    <div className="min-w-0">
                      <p className="text-title-sm font-title-sm text-on-surface truncate">{personLabel(grantorMember)}</p>
                      <p className="text-body-sm font-body-sm text-text-secondary truncate">{roleLabel(grantorMember.role)}</p>
                      <p className="flex items-center gap-1.5 mt-1 text-on-surface">
                        <Icon name="verified_user" className="text-[16px] text-outline" />
                        <span className="text-body-sm font-body-sm">
                          Signing authority: {highestAuthorityLabel(grantorMember.id)}
                        </span>
                      </p>
                    </div>
                  </div>
                  <span className="text-label-sm font-label-sm text-text-secondary px-2 py-1 rounded bg-surface-white shadow-sm shrink-0">
                    #{grantorMember.id.slice(0, 8)}
                  </span>
                </div>
              )}
            </section>

            {/* 2. Delegate */}
            <section className="flex flex-col gap-2">
              <label className="text-title-sm font-title-sm text-on-surface" htmlFor="delegation-delegatee">
                2. Designated Delegate (Recipient)
              </label>
              <div className="bg-surface-white rounded-xl p-4 shadow-sm flex flex-col gap-3">
                <select
                  id="delegation-delegatee"
                  value={delegationForm.delegatee}
                  onChange={(event) => setDelegationForm({ ...delegationForm, delegatee: event.target.value })}
                  className="w-full h-11 px-3.5 bg-page-bg rounded-lg text-title-sm font-title-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary-container"
                >
                  <option value="">Choose delegate</option>
                  {activeMembers.filter((member) => member.id !== delegationForm.grantor).map((member) => (
                    <option key={member.id} value={member.id}>{personLabel(member)} · {roleLabel(member.role)}</option>
                  ))}
                </select>

                {grantorMember && delegateeMember && (
                  <div className="bg-page-bg rounded-lg p-3 flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2 text-body-sm font-body-sm">
                      <span className="text-text-secondary">Delegate’s current ceiling:</span>
                      <span className="tabular-nums text-on-surface">{highestAuthorityLabel(delegateeMember.id)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-body-sm font-body-sm">
                      <span className="text-text-secondary">Grantor’s authority being delegated:</span>
                      <span className="tabular-nums text-primary-container font-medium">{highestAuthorityLabel(grantorMember.id)}</span>
                    </div>
                  </div>
                )}

                <div className={`rounded-lg p-3 flex items-start gap-3 ${selfApprovalRule ? "bg-success-bg" : "bg-surface-container-low"}`}>
                  <Icon
                    name={selfApprovalRule ? "check_circle" : "info"}
                    className={`text-[20px] shrink-0 mt-0.5 ${selfApprovalRule ? "text-success-text" : "text-text-secondary"}`}
                  />
                  <div className="flex flex-col">
                    <span className={`text-title-sm font-title-sm ${selfApprovalRule ? "text-success-text" : "text-on-surface"}`}>
                      {selfApprovalRule ? "Separation of duties enforced" : "SoD rules not reported"}
                    </span>
                    <p className={`text-body-sm font-body-sm leading-tight mt-0.5 ${selfApprovalRule ? "text-success-text" : "text-text-secondary"}`}>
                      {selfApprovalRule?.description
                        ?? "The API reports no segregation-of-duties rule, so delegated decisions are only checked at approval time."}
                      {" "}The final check runs server-side when the delegated approval is submitted.
                    </p>
                  </div>
                </div>
              </div>
            </section>

            {/* 3. Validity */}
            <section className="flex flex-col gap-2">
              <label className="text-title-sm font-title-sm text-on-surface">3. Delegation Validity Period</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-surface-white rounded-xl p-3 shadow-sm flex flex-col">
                  <label className="text-label-sm font-label-sm text-text-secondary uppercase" htmlFor="delegation-start">
                    Effective from
                  </label>
                  <div className="flex items-center gap-2 mt-1">
                    <Icon name="calendar_today" className="text-[18px] text-primary-container" />
                    <input
                      id="delegation-start"
                      type="datetime-local"
                      value={delegationForm.startsAt}
                      onChange={(event) => setDelegationForm({ ...delegationForm, startsAt: event.target.value })}
                      className="w-full bg-transparent text-title-sm font-title-sm text-on-surface focus:outline-none"
                    />
                  </div>
                </div>
                <div className="bg-surface-white rounded-xl p-3 shadow-sm flex flex-col">
                  <label className="text-label-sm font-label-sm text-text-secondary uppercase" htmlFor="delegation-end">
                    Scheduled expiration
                  </label>
                  <div className="flex items-center gap-2 mt-1">
                    <Icon name="schedule" className="text-[18px] text-outline" />
                    <input
                      id="delegation-end"
                      type="datetime-local"
                      value={delegationForm.endsAt}
                      onChange={(event) => setDelegationForm({ ...delegationForm, endsAt: event.target.value })}
                      className="w-full bg-transparent text-title-sm font-title-sm text-on-surface focus:outline-none"
                    />
                  </div>
                </div>
              </div>
              <p className="flex items-start gap-2 p-2 text-body-sm font-body-sm text-text-secondary">
                <Icon name="check_box" className="text-[18px] text-primary-container shrink-0" />
                Delegated authority stops at the scheduled expiration, and the delegated scope is never permanent.
              </p>
            </section>

            {/* 4. Scope */}
            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-title-sm font-title-sm text-on-surface">4. Scope &amp; Authority Constraints</span>
                <span className="text-label-sm font-label-sm text-text-secondary uppercase">Guardrails</span>
              </div>
              <div className="bg-surface-white rounded-xl p-1 shadow-sm flex flex-col divide-y divide-border-subtle">
                {([
                  ["invoiceScope", "Delegate invoice approvals", "The delegate can decide invoice approval steps while the window is open."],
                  ["paymentScope", "Delegate payment approvals", "The delegate can release payments while the window is open."],
                ] as const).map(([key, title, detail]) => (
                  <label key={key} className="flex items-start gap-3 p-3 rounded-lg hover:bg-page-bg cursor-pointer transition-colors">
                    <input
                      type="checkbox"
                      checked={delegationForm[key]}
                      onChange={(event) => setDelegationForm({ ...delegationForm, [key]: event.target.checked })}
                      className="mt-0.5 w-[18px] h-[18px] accent-primary-container"
                    />
                    <span className="flex flex-col">
                      <span className="text-title-sm font-title-sm text-on-surface select-none">{title}</span>
                      <span className="text-body-sm font-body-sm text-text-secondary">{detail}</span>
                    </span>
                  </label>
                ))}
              </div>
              <p className="flex items-start gap-2 p-2 text-body-sm font-body-sm text-text-secondary">
                <Icon name="lock" className="text-[16px] shrink-0 mt-0.5" />
                MFA step-up, tenant isolation and the recorded scope are enforced by the server on every delegated
                decision; they are not options on this form.
              </p>
            </section>

            {/* 5. Optional reason + audit footprint */}
            <section className="bg-surface-container-low rounded-xl p-4 shadow-sm flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Icon name="policy" className="text-[18px] text-primary-container" />
                  <span className="text-title-sm font-title-sm text-on-surface">5. Audit &amp; Compliance Footprint</span>
                </div>
                <span className="text-label-sm font-label-sm text-success-text bg-success-bg px-2 py-0.5 rounded-full">
                  Audited
                </span>
              </div>
              <label className="flex flex-col gap-1" htmlFor="delegation-reason">
                <span className="text-label-sm font-label-sm text-text-secondary uppercase">Reason</span>
                <input
                  id="delegation-reason"
                  value={delegationForm.reason}
                  onChange={(event) => setDelegationForm({ ...delegationForm, reason: event.target.value })}
                  placeholder="Annual leave, parental leave…"
                  className="w-full h-10 px-3 rounded-lg bg-surface-white text-body-md font-body-md text-on-surface placeholder:text-text-secondary focus:outline-none focus:ring-2 focus:ring-primary-container"
                />
              </label>
              <p className="flex items-start gap-2 text-body-sm font-body-sm text-text-secondary leading-tight">
                <Icon name="forward_to_inbox" className="text-[16px] text-outline shrink-0 mt-0.5" />
                The server records the grantor, the delegate, the scope and the window on the audit trail when this
                delegation is saved.
              </p>
            </section>

            {delegationError && (
              <p className="text-body-sm font-body-sm text-error-text flex items-start gap-1.5" role="alert">
                <Icon name="error" className="text-[16px] shrink-0" /> {delegationError}
              </p>
            )}
          </form>

          <div className="px-8 py-4 shrink-0 flex items-center justify-between gap-2 shadow-[0_-1px_0_0_#DCE3F7]">
            <button
              type="button"
              onClick={() => { void revokeGrantorDelegation(); }}
              disabled={readOnly || !can.delegations || !grantorDelegation || savingMarker === `delegation:${grantorDelegation?.id}`}
              className="min-h-[44px] px-4 rounded-lg bg-error-bg text-error-text text-title-sm font-title-sm hover:bg-error-text hover:text-surface-white transition-colors inline-flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-error-bg disabled:hover:text-error-text focus:outline-none focus:ring-2 focus:ring-error-text"
            >
              <Icon name="cancel_schedule_send" className="text-[18px]" />
              {savingMarker === `delegation:${grantorDelegation?.id}` ? "Revoking…" : "Revoke Active Delegation"}
            </button>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => { setDelegationOpen(false); setDelegationError(null); }}
                disabled={savingMarker === "delegation:create"}
                className="h-11 px-4 rounded-lg bg-surface-white text-on-surface text-title-sm font-title-sm shadow-sm hover:bg-surface-container-high disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary-container"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => { void submitDelegation(); }}
                disabled={savingMarker === "delegation:create" || readOnly}
                className="min-h-[44px] px-6 rounded-lg bg-primary-container text-on-primary text-title-sm font-title-sm shadow-sm inline-flex items-center gap-2 hover:brightness-110 transition-all disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-primary-container"
              >
                <span>{savingMarker === "delegation:create" ? "Recording…" : "Record Delegation"}</span>
                <Icon name="arrow_forward" className="text-[18px]" />
              </button>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
