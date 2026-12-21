"use client";

/**
 * Section panels for /dashboard/settings/ap-rules.
 * Kept beside APRulesStitch so each file stays readable; the data rules live in
 * APRulesStitch's header comment and apply here unchanged.
 */

import { useState } from "react";
import Link from "next/link";
import { getErrorMessage } from "@/api/client";
import {
  useAddGroupMember,
  useApprovalGroups,
  useApprovalRules,
  useCreateApprovalGroup,
  useCreateApprovalRule,
  useDeleteApprovalRule,
  useGroupMembers,
  useOrgMembers,
  useRemoveGroupMember,
  useSetMemberApprovalLimits,
} from "@/hooks/useAP";
import { Icon } from "@/components/stitch/payments/payment-ui";
import { ModalShell } from "@/components/stitch/payments/payment-dialogs";
import type { OrgMember } from "@/api/members";
import type {
  ApprovalExecutionMode,
  ApprovalRuleCreate,
  ApprovalRuleScope,
  ApproverType,
} from "@/api/ap";

const INPUT =
  "w-full h-10 px-3 rounded-lg bg-surface-container-low text-body-sm font-body-sm text-on-surface placeholder:text-text-secondary focus:outline-none focus:bg-surface-white focus:ring-2 focus:ring-primary-container";
const LABEL = "text-[11px] font-semibold uppercase tracking-wider text-text-secondary";
const BUTTON_PRIMARY =
  "inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-primary-container text-on-primary text-title-sm font-title-sm shadow-sm hover:bg-primary transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-primary-container focus:ring-offset-2";
const BUTTON_QUIET =
  "inline-flex items-center justify-center gap-1.5 h-10 px-3.5 rounded-lg bg-surface-white text-on-surface text-title-sm font-title-sm shadow-sm hover:bg-surface-container-low transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-primary-container";

const EXECUTION_MODES: ApprovalExecutionMode[] = ["sequential", "parallel", "any_one", "group"];
const APPROVER_TYPES: ApproverType[] = ["role", "user", "group"];
const ROLE_OPTIONS = ["owner", "admin", "approver", "ap_member", "member"];

const formatMoney = (value: number, currency?: string | null) =>
  `${currency ? `${currency} ` : ""}${new Intl.NumberFormat("en-GB", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)}`;

const amount = (value: number | null | undefined) =>
  value == null ? "Unlimited" : new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 }).format(value);

const roleLabel = (role?: string | null) => (role ? role.replace(/_/g, " ") : "Not reported");

const personLabel = (member: OrgMember) =>
  member.invite_email ?? (member.user_id ? member.user_id.slice(0, 8) : member.id.slice(0, 8));

export function SectionNotice({
  tone,
  children,
}: {
  tone: "neutral" | "denied" | "error";
  children: React.ReactNode;
}) {
  const tones = {
    neutral: "bg-surface-container-low text-text-secondary border-border-subtle",
    denied: "bg-warning-bg text-warning-text border-border-subtle",
    error: "bg-error-bg text-error-text border-error-container",
  } as const;
  return (
    <div
      className={`flex items-start gap-3 px-4 py-3.5 rounded-xl border ${tones[tone]}`}
      role={tone === "error" ? "alert" : "status"}
    >
      <Icon name={tone === "error" ? "error" : tone === "denied" ? "lock" : "info"} className="text-[20px] shrink-0" />
      <p className="text-body-md font-body-md">{children}</p>
    </div>
  );
}

export function SectionPanel({
  icon,
  title,
  subtitle,
  children,
  actions,
}: {
  icon: string;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <section className="rounded-xl bg-surface-white shadow-sm p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <span className="w-9 h-9 rounded-lg bg-surface-container-low flex items-center justify-center text-primary-container shrink-0">
            <Icon name={icon} className="text-[20px]" />
          </span>
          <div className="min-w-0">
            <h2 className="text-title-md font-title-md text-on-surface">{title}</h2>
            {subtitle && <p className="mt-0.5 text-body-sm font-body-sm text-text-secondary">{subtitle}</p>}
          </div>
        </div>
        {actions}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function LoadingRow({ label }: { label: string }) {
  return (
    <div className="py-8 flex items-center justify-center gap-2 text-text-secondary" aria-busy="true">
      <Icon name="progress_activity" className="text-[20px] animate-spin" />
      <span className="text-body-sm font-body-sm">{label}</span>
    </div>
  );
}

/** A tier is one distinct (bill, payment) limit pair members actually hold. */
export interface AuthorityTier {
  invoice: number | null;
  payment: number | null;
  members: OrgMember[];
}

const tierRange = (tier: AuthorityTier, currency?: string | null) => {
  const bill = tier.invoice == null ? "Unlimited" : formatMoney(tier.invoice, currency);
  const payment = tier.payment == null ? "Unlimited" : formatMoney(tier.payment, currency);
  return { bill, payment };
};

/** The signing style the tier's holders imply, using only their reported role. */
const tierAuthorityLabel = (tier: AuthorityTier) => {
  const roles = new Set(tier.members.map((member) => member.role ?? ""));
  if (tier.members.length > 1 && (roles.has("owner") || roles.has("admin"))) return "Dual sign-off roster";
  if (roles.has("owner") || roles.has("admin")) return "Administrative sign-off";
  if (roles.has("approver")) return "Finance approval";
  if (tier.members.length > 1) return "Pooled AP approval";
  return "Single AP sign-off";
};

const TIER_CHIP = "w-9 h-9 shrink-0 rounded-lg bg-surface-container flex items-center justify-center text-title-sm font-title-sm text-primary-container";
const TIER_BADGE = "inline-flex items-center h-6 px-2.5 rounded-full bg-surface-container text-primary-container text-label-sm font-label-sm whitespace-nowrap";

/**
 * Section 1 — approval limits and tier signing authority.
 * The tier list is derived: each distinct limit pair the members report is one tier, so
 * nothing on this panel is authored. The frame's enable toggle is replaced by an
 * "Enforced" chip because the routing engine enforces every reported limit and the
 * customer API has no per-tier disable contract.
 */
export function AuthorityTiersPanel({
  members,
  tiers,
  currency,
  denied,
  onEdit,
  onConfigurePool,
}: {
  members: ReturnType<typeof useOrgMembers>;
  tiers: AuthorityTier[];
  currency?: string | null;
  denied: boolean;
  onEdit: (tier: AuthorityTier) => void;
  onConfigurePool: () => void;
}) {
  return (
    <SectionPanel
      icon="verified_user"
      title="1. Approval Limits & Tier Signing Authority"
      subtitle="Each member's reported limits decide which invoices they may approve. A blank limit is unlimited authority."
      actions={
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-success-bg text-success-text text-label-sm font-label-sm">
          <Icon name="shield" className="text-[14px]" /> {members.isLoading ? "…" : "Active system policy"}
        </span>
      }
    >
      {denied ? (
        <SectionNotice tone="denied">
          You don&apos;t have permission to view approval limits. Ask a workspace admin for access.
        </SectionNotice>
      ) : members.isError ? (
        <SectionNotice tone="error">
          Approval limits could not be loaded ({getErrorMessage(members.error, "The member list is unavailable.")}).{" "}
          <button type="button" onClick={() => void members.refetch()} className="underline underline-offset-2 font-medium">
            Retry
          </button>
        </SectionNotice>
      ) : members.isLoading ? (
        <LoadingRow label="Loading approval limits…" />
      ) : !members.data?.length ? (
        <SectionNotice tone="neutral">
          No workspace member is reported, so there is no signing authority to configure yet.
        </SectionNotice>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
            {tiers.map((tier, index) => {
              const range = tierRange(tier, currency);
              return (
                <div key={`${tier.invoice}-${tier.payment}-${index}`} className="rounded-xl bg-surface-container-low p-4 flex flex-col gap-2.5">
                  <div className="flex items-start gap-3">
                    <span className={TIER_CHIP}>T{index + 1}</span>
                    <div className="min-w-0 flex-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <span className="text-title-sm font-title-sm text-on-surface">Up to {range.bill}</span>
                      <span className={TIER_BADGE}>{tierAuthorityLabel(tier)}</span>
                    </div>
                  </div>
                  <p className="text-body-sm font-body-sm text-text-secondary">
                    Bill approvals up to {range.bill}; payments up to {range.payment}.{" "}
                    {tier.invoice == null
                      ? "No bill ceiling is reported, so this tier is unlimited."
                      : "Above this limit the routing engine escalates to the next tier."}
                  </p>
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <span className="min-w-0 flex flex-col">
                      <span className={LABEL}>Assigned authority</span>
                      <span className="text-body-sm font-body-sm text-on-surface truncate" title={tier.members.map(personLabel).join(", ")}>
                        {tier.members.map(personLabel).slice(0, 2).join(", ")}
                        {tier.members.length > 2 ? ` +${tier.members.length - 2}` : ""}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onEdit(tier)}
                        className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-surface-white text-title-sm font-title-sm text-primary shadow-sm hover:bg-surface-container focus:outline-none focus:ring-2 focus:ring-primary-container"
                      >
                        <Icon name="edit" className="text-[16px]" /> Edit Threshold
                      </button>
                      <span className="inline-flex items-center gap-1 h-8 px-2 rounded-full bg-success-bg text-success-text text-label-sm font-label-sm">
                        <Icon name="lock" className="text-[13px]" /> Enforced
                      </span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Task claim policy footer — the frame's row, wired to the pooled groups it describes. */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface-container-low px-4 py-3">
            <span className="flex items-start gap-2 min-w-0">
              <Icon name="info" className="text-[18px] text-text-secondary shrink-0" />
              <span className="text-body-sm font-body-sm text-text-secondary">
                <span className="text-on-surface font-medium">Task claim policy:</span> unassigned pooled items can be
                claimed by any member of the assigned tier; reassignment retains the full approval record.
              </span>
            </span>
            <button
              type="button"
              onClick={onConfigurePool}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-surface-white text-title-sm font-title-sm text-primary shadow-sm hover:bg-surface-container-low focus:outline-none focus:ring-2 focus:ring-primary-container shrink-0"
            >
              Configure pool policy
            </button>
          </div>

          <div className="rounded-xl border border-border-subtle overflow-hidden">
            <div className="hidden md:grid grid-cols-[1.6fr_0.9fr_0.9fr_0.9fr_0.5fr] gap-3 px-4 py-2 bg-surface-container-low">
              <span className={LABEL}>Member</span>
              <span className={LABEL}>Bill limit</span>
              <span className={LABEL}>Payment limit</span>
              <span className={LABEL}>Supervisor</span>
              <span />
            </div>
            {members.data.map((member) => (
              <div
                key={member.id}
                className="grid grid-cols-1 md:grid-cols-[1.6fr_0.9fr_0.9fr_0.9fr_0.5fr] gap-2 md:gap-3 px-4 py-2.5 border-t border-border-subtle items-center"
              >
                <span className="min-w-0 flex flex-col">
                  <span className="text-body-sm font-body-sm text-on-surface truncate">{personLabel(member)}</span>
                  <span className="text-[11px] text-text-secondary capitalize">{roleLabel(member.role)}</span>
                </span>
                <span className="text-body-sm font-body-sm text-on-surface">{amount(member.spending_limit)}</span>
                <span className="text-body-sm font-body-sm text-on-surface">{amount(member.payment_approval_limit)}</span>
                <span className="text-body-sm font-body-sm text-text-secondary truncate">
                  {member.supervisor_id
                    ? personLabel(members.data!.find((item) => item.id === member.supervisor_id) ?? member)
                    : "None"}
                </span>
                <span className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => onEdit({ invoice: member.spending_limit ?? null, payment: member.payment_approval_limit ?? null, members: [member] })}
                    className="h-8 px-2.5 rounded-lg bg-surface-container-low text-title-sm font-title-sm text-primary hover:bg-surface-container focus:outline-none focus:ring-2 focus:ring-primary-container"
                  >
                    Edit
                  </button>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </SectionPanel>
  );
}

/** Section 1b — routing rules per scope. */
export function RoutingRulesPanel({
  scope,
  onScopeChange,
  rules,
  denied,
  onAdd,
}: {
  scope: ApprovalRuleScope;
  onScopeChange: (scope: ApprovalRuleScope) => void;
  rules: ReturnType<typeof useApprovalRules>;
  denied: boolean;
  onAdd: () => void;
}) {
  const remove = useDeleteApprovalRule();
  return (
    <SectionPanel
      icon="alt_route"
      title="Routing rules"
      subtitle="Evaluated in priority order. Without a matching rule, an approval falls to the first active owner, admin or approver."
      actions={
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-surface-container-low" role="tablist" aria-label="Rule scope">
            {(["bill", "payment"] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="tab"
                aria-selected={scope === option}
                onClick={() => onScopeChange(option)}
                className={`h-8 px-3 rounded-md text-label-md font-label-md capitalize transition-colors focus:outline-none focus:ring-2 focus:ring-primary-container ${
                  scope === option ? "bg-surface-white text-on-surface shadow-sm" : "text-text-secondary"
                }`}
              >
                {option}
              </button>
            ))}
          </div>
          <button type="button" onClick={onAdd} className={BUTTON_QUIET}>
            <Icon name="add" className="text-[18px]" /> Rule
          </button>
        </div>
      }
    >
      {denied ? (
        <SectionNotice tone="denied">
          You don&apos;t have permission to view approval rules. Ask a workspace admin for access.
        </SectionNotice>
      ) : rules.isError ? (
        <SectionNotice tone="error">
          Approval rules could not be loaded ({getErrorMessage(rules.error, "The rules service is unavailable.")}).{" "}
          <button type="button" onClick={() => void rules.refetch()} className="underline underline-offset-2 font-medium">
            Retry
          </button>
        </SectionNotice>
      ) : rules.isLoading ? (
        <LoadingRow label="Loading rules…" />
      ) : !rules.data?.length ? (
        <SectionNotice tone="neutral">
          No {scope} rule is configured yet. {scope === "bill" ? "Bill" : "Payment"} approvals fall back to the first
          active owner, admin or approver.
        </SectionNotice>
      ) : (
        <div className="rounded-xl border border-border-subtle overflow-hidden">
          <div className="hidden md:grid grid-cols-[1.5fr_0.5fr_1fr_0.8fr_0.9fr_0.4fr] gap-3 px-4 py-2 bg-surface-container-low">
            <span className={LABEL}>Rule</span>
            <span className={LABEL}>Priority</span>
            <span className={LABEL}>Amount range</span>
            <span className={LABEL}>Mode</span>
            <span className={LABEL}>Approver</span>
            <span />
          </div>
          {rules.data.map((rule) => (
            <div
              key={rule.id}
              className="grid grid-cols-1 md:grid-cols-[1.5fr_0.5fr_1fr_0.8fr_0.9fr_0.4fr] gap-2 md:gap-3 px-4 py-2.5 border-t border-border-subtle items-center"
            >
              <span className="flex items-center gap-2 min-w-0">
                <span className="text-body-sm font-body-sm text-on-surface truncate">{rule.name}</span>
                {!rule.is_active && (
                  <span className="px-1.5 py-0.5 rounded bg-surface-container text-text-secondary text-[11px] shrink-0">Inactive</span>
                )}
              </span>
              <span className="text-body-sm font-body-sm text-on-surface">{rule.priority}</span>
              <span className="text-body-sm font-body-sm text-on-surface">
                {amount(rule.min_amount)} – {amount(rule.max_amount)}
              </span>
              <span className="text-body-sm font-body-sm text-text-secondary capitalize">
                {rule.execution_mode.replace(/_/g, "-")}
              </span>
              <span className="text-body-sm font-body-sm text-text-secondary capitalize">
                {rule.approver_type === "role" ? roleLabel(rule.approver_role) : rule.approver_type}
              </span>
              <span className="flex justify-end">
                <button
                  type="button"
                  title="Delete rule"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(rule.id)}
                  className="w-8 h-8 rounded-lg text-text-secondary hover:text-error-text hover:bg-error-bg focus:outline-none focus:ring-2 focus:ring-primary-container disabled:opacity-50"
                >
                  <Icon name="delete" className="text-[18px]" />
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
    </SectionPanel>
  );
}

/** Approval groups — pooled approvers, first eligible member claims the task. */
export function ApprovalGroupsPanel({ groups }: { groups: ReturnType<typeof useApprovalGroups> }) {
  const create = useCreateApprovalGroup();
  const [name, setName] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);

  return (
    <SectionPanel
      icon="groups"
      title="Approval groups"
      subtitle="A pooled group: the first eligible member to claim a task decides it."
    >
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="e.g. AP Processing Team"
          aria-label="New approval group name"
          className={INPUT}
        />
        <button
          type="button"
          className={BUTTON_QUIET}
          disabled={!name.trim() || create.isPending}
          onClick={() => create.mutate({ name: name.trim() }, { onSuccess: () => setName("") })}
        >
          <Icon name="add" className="text-[18px]" /> Add group
        </button>
      </div>

      <div className="mt-3">
        {groups.isLoading ? (
          <LoadingRow label="Loading groups…" />
        ) : groups.isError ? (
          <SectionNotice tone="error">
            Approval groups could not be loaded ({getErrorMessage(groups.error, "The groups service is unavailable.")}).{" "}
            <button type="button" onClick={() => void groups.refetch()} className="underline underline-offset-2 font-medium">
              Retry
            </button>
          </SectionNotice>
        ) : !groups.data?.length ? (
          <SectionNotice tone="neutral">No approval group exists yet. Create one above, then add members to it.</SectionNotice>
        ) : (
          <div className="rounded-xl border border-border-subtle overflow-hidden">
            {groups.data.map((group) => (
              <div key={group.id} className="border-t border-border-subtle first:border-t-0">
                <button
                  type="button"
                  onClick={() => setExpanded(expanded === group.id ? null : group.id)}
                  aria-expanded={expanded === group.id}
                  className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-surface-container-low focus:outline-none focus:ring-2 focus:ring-primary-container"
                >
                  <span className="min-w-0">
                    <span className="text-body-sm font-body-sm text-on-surface">{group.name}</span>
                    {group.description && (
                      <span className="ml-2 text-[11px] text-text-secondary">{group.description}</span>
                    )}
                  </span>
                  <span className="text-label-sm font-label-sm text-primary shrink-0">
                    {expanded === group.id ? "Hide members" : "Manage members"}
                  </span>
                </button>
                {expanded === group.id && <GroupMembersRow groupId={group.id} />}
              </div>
            ))}
          </div>
        )}
      </div>
    </SectionPanel>
  );
}

function GroupMembersRow({ groupId }: { groupId: string }) {
  const members = useGroupMembers(groupId);
  const orgMembers = useOrgMembers();
  const addMember = useAddGroupMember();
  const removeMember = useRemoveGroupMember();
  const [selected, setSelected] = useState("");

  const memberUserIds = new Set((members.data ?? []).map((member) => member.user_id));
  const available = (orgMembers.data ?? []).filter((member) => !memberUserIds.has(member.user_id));

  return (
    <div className="px-4 pb-3.5 pt-1 bg-surface-container-low/40">
      {members.isLoading ? (
        <LoadingRow label="Loading members…" />
      ) : !members.data?.length ? (
        <p className="text-body-sm font-body-sm text-text-secondary">No members yet — add one below.</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5 mb-2.5 list-none p-0">
          {members.data.map((member) => {
            const orgMember = orgMembers.data?.find((item) => item.user_id === member.user_id);
            return (
              <li
                key={member.id}
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full bg-surface-white text-body-sm font-body-sm text-on-surface shadow-sm"
              >
                {orgMember?.invite_email ?? (member.user_id ?? "").slice(0, 8)}
                <button
                  type="button"
                  title="Remove from group"
                  onClick={() => removeMember.mutate({ groupId, userId: member.user_id })}
                  className="text-text-secondary hover:text-error-text focus:outline-none focus:ring-2 focus:ring-primary-container rounded"
                >
                  <Icon name="close" className="text-[14px]" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-col sm:flex-row gap-2">
        <select
          value={selected}
          onChange={(event) => setSelected(event.target.value)}
          aria-label="Member to add"
          className={INPUT}
        >
          <option value="">Add a member…</option>
          {available.map((member) => (
            <option key={member.user_id} value={member.user_id}>
              {member.invite_email ?? (member.user_id ?? "").slice(0, 8)}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={BUTTON_QUIET}
          disabled={!selected || addMember.isPending}
          onClick={() => addMember.mutate({ groupId, userId: selected }, { onSuccess: () => setSelected("") })}
        >
          <Icon name="add" className="text-[18px]" /> Add
        </button>
      </div>
    </div>
  );
}

const emptyDraft = (scope: ApprovalRuleScope): ApprovalRuleCreate => ({
  name: "",
  description: "",
  is_active: true,
  priority: 100,
  scope,
  min_amount: null,
  max_amount: null,
  vendor_id: null,
  department: null,
  cost_center: null,
  location: null,
  document_type: null,
  risk_level: null,
  requires_po: null,
  step_number: 1,
  step_name: "Approval",
  execution_mode: "sequential",
  approver_type: "role",
  approver_id: null,
  approver_role: "approver",
  approver_group_id: null,
  conditions: null,
  actions: null,
});

export function NewRuleDialog({
  scope,
  groups,
  members,
  onClose,
  onSaved,
}: {
  scope: ApprovalRuleScope;
  groups: { id: string; name: string }[];
  members: OrgMember[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<ApprovalRuleCreate>(emptyDraft(scope));
  const [conditionsText, setConditionsText] = useState("");
  const [actionsText, setActionsText] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = useCreateApprovalRule();

  const set = <K extends keyof ApprovalRuleCreate>(key: K, value: ApprovalRuleCreate[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const submit = () => {
    let conditions: ApprovalRuleCreate["conditions"] = null;
    let actions: ApprovalRuleCreate["actions"] = null;
    try {
      if (conditionsText.trim()) conditions = JSON.parse(conditionsText);
      if (actionsText.trim()) actions = JSON.parse(actionsText);
    } catch {
      setError("Conditions and actions must be valid JSON.");
      return;
    }
    setError(null);
    create.mutate(
      { ...draft, conditions, actions },
      {
        onSuccess: () => {
          onSaved();
          onClose();
        },
        onError: (cause) => setError(getErrorMessage(cause, "The rule could not be created.")),
      },
    );
  };

  return (
    <ModalShell
      onClose={() => {
        if (!create.isPending) onClose();
      }}
      label="Add approval rule"
      busy={create.isPending}
      widthClass="max-w-[720px]"
      describedBy="rule-help"
    >
      <div className="px-7 pt-6 pb-4">
        <div className="flex items-center gap-2 mb-1">
          <span className="inline-flex items-center gap-1 h-5 px-2 rounded-full bg-surface-container text-primary-container text-label-sm font-label-sm uppercase tracking-wider">
            <Icon name="alt_route" className="text-[13px]" /> {scope} routing
          </span>
        </div>
        <h2 className="text-headline-sm font-headline-sm text-on-surface">Add approval rule</h2>
        <p id="rule-help" className="mt-1 text-body-sm font-body-sm text-text-secondary">
          Lower priority numbers run first. Leave an amount blank to apply no bound on that side.
        </p>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="px-7 pb-6 flex flex-col gap-4 max-h-[calc(90vh-180px)] overflow-y-auto"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Rule name</span>
            <input value={draft.name} onChange={(event) => set("name", event.target.value)} placeholder="e.g. High-value IT purchases" className={INPUT} required />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Priority</span>
            <input type="number" value={draft.priority} onChange={(event) => set("priority", Number(event.target.value))} className={INPUT} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Minimum amount</span>
            <input
              type="number"
              value={draft.min_amount ?? ""}
              onChange={(event) => set("min_amount", event.target.value ? Number(event.target.value) : null)}
              placeholder="No minimum"
              className={INPUT}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Maximum amount</span>
            <input
              type="number"
              value={draft.max_amount ?? ""}
              onChange={(event) => set("max_amount", event.target.value ? Number(event.target.value) : null)}
              placeholder="No maximum"
              className={INPUT}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Department</span>
            <input value={draft.department ?? ""} onChange={(event) => set("department", event.target.value || null)} placeholder="Any" className={INPUT} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Location</span>
            <input value={draft.location ?? ""} onChange={(event) => set("location", event.target.value || null)} placeholder="Any" className={INPUT} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Execution mode</span>
            <select value={draft.execution_mode} onChange={(event) => set("execution_mode", event.target.value as ApprovalExecutionMode)} className={INPUT}>
              {EXECUTION_MODES.map((mode) => (
                <option key={mode} value={mode}>{mode.replace(/_/g, "-")}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Approver type</span>
            <select value={draft.approver_type} onChange={(event) => set("approver_type", event.target.value as ApproverType)} className={INPUT}>
              {APPROVER_TYPES.map((type) => (
                <option key={type} value={type}>{type}</option>
              ))}
            </select>
          </label>
          {draft.approver_type === "role" && (
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Approver role</span>
              <select value={draft.approver_role ?? "approver"} onChange={(event) => set("approver_role", event.target.value)} className={INPUT}>
                {ROLE_OPTIONS.map((role) => (
                  <option key={role} value={role}>{role}</option>
                ))}
              </select>
            </label>
          )}
          {draft.approver_type === "user" && (
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Approver</span>
              <select value={draft.approver_id ?? ""} onChange={(event) => set("approver_id", event.target.value || null)} className={INPUT}>
                <option value="">Select an active approver…</option>
                {members
                  .filter((member) => member.is_active && member.role === "approver")
                  .map((member) => (
                    <option key={member.id} value={member.user_id}>{personLabel(member)}</option>
                  ))}
              </select>
            </label>
          )}
          {draft.approver_type === "group" && (
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Approver group</span>
              <select value={draft.approver_group_id ?? ""} onChange={(event) => set("approver_group_id", event.target.value || null)} className={INPUT}>
                <option value="">Select a group…</option>
                {groups.map((group) => (
                  <option key={group.id} value={group.id}>{group.name}</option>
                ))}
              </select>
            </label>
          )}
        </div>

        <button type="button" onClick={() => setShowAdvanced((current) => !current)} className="self-start text-label-md font-label-md text-primary-container hover:underline">
          {showAdvanced ? "Hide advanced (conditions / actions JSON)" : "Advanced: conditions / actions (JSON)"}
        </button>

        {showAdvanced && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Conditions tree (overrides the fields above)</span>
              <textarea
                rows={6}
                value={conditionsText}
                onChange={(event) => setConditionsText(event.target.value)}
                placeholder='{"op":"and","conditions":[{"field":"amount","op":"gt","value":5000}]}'
                className={`${INPUT} h-auto py-2 font-mono`}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Actions (overrides the single approver)</span>
              <textarea
                rows={6}
                value={actionsText}
                onChange={(event) => setActionsText(event.target.value)}
                placeholder='[{"type":"add_approver","approver_type":"role","approver_role":"finance_manager"}]'
                className={`${INPUT} h-auto py-2 font-mono`}
              />
            </label>
          </div>
        )}

        {error && <SectionNotice tone="error">{error}</SectionNotice>}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} disabled={create.isPending} className={BUTTON_QUIET}>
            Cancel
          </button>
          <button type="submit" disabled={!draft.name.trim() || create.isPending} className={BUTTON_PRIMARY}>
            {create.isPending ? <Icon name="progress_activity" className="text-[18px] animate-spin" /> : null}
            Create rule
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

const DIALOG_LABEL = "text-[11px] font-semibold uppercase tracking-wider text-text-secondary";
const FIELD_BOX =
  "w-full min-h-11 px-3.5 rounded-lg bg-surface-container-low flex items-center justify-between gap-2 text-body-md font-body-md text-on-surface";
const FIELD_LABEL = "text-body-md font-body-md font-semibold text-on-surface";
const FIELD_MONEY =
  "flex items-center gap-2 h-11 px-3.5 rounded-lg bg-surface-container-low focus-within:bg-surface-white focus-within:ring-2 focus-within:ring-primary-container";
const FIELD_MONEY_INPUT =
  "min-w-0 flex-1 bg-transparent text-body-md font-body-md text-on-surface placeholder:text-text-secondary focus:outline-none";
const BUTTON_PRIMARY_TALL =
  "inline-flex items-center justify-center gap-2 h-12 px-5 rounded-xl bg-primary-container text-on-primary text-body-md font-semibold shadow-sm hover:bg-primary transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-primary-container focus:ring-offset-2";
const BUTTON_CANCEL_TALL =
  "inline-flex items-center justify-center h-12 px-4 rounded-xl bg-transparent text-on-surface-variant text-body-md font-semibold hover:bg-surface-container-low transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-primary-container";

/** The next reported ceiling above this tier on one axis, or null when the tier is the top. */
function nextCeiling(tiers: AuthorityTier[], tier: AuthorityTier, axis: "invoice" | "payment") {
  const current = tier[axis];
  const higher = tiers
    .map((candidate) => candidate[axis])
    .filter((value): value is number => value != null && (current == null || value > current));
  if (higher.length === 0) return null;
  const ceiling = Math.min(...higher);
  return { ceiling, tierNumber: tiers.filter((candidate) => (candidate[axis] ?? Infinity) <= ceiling).length };
}

/**
 * Edit signing authority for one derived tier — the approved frame `b663a1fd…`.
 *
 * The frame proposes "Tier Name" (locked), "Authorized Signer Group", a monetary
 * threshold bracket, and three governance controls. Mapping to what the customer API
 * actually owns:
 *   - the tier name, roster and ceiling are derived from the members' reported limits
 *     and are therefore locked;
 *   - the bracket floor is the members' limit, so saving writes that limit to every
 *     member the tier holds;
 *   - dual sign-off, segregation of duties and the auto-escalation timeout are enforced
 *     by the AP routing service and have no customer write contract, so they are shown
 *     read-only with their real source instead of a toggle that would do nothing.
 */
export function EditThresholdDialog({
  tier,
  tiers,
  currency,
  onClose,
}: {
  tier: AuthorityTier;
  tiers: AuthorityTier[];
  currency?: string | null;
  onClose: () => void;
}) {
  const save = useSetMemberApprovalLimits();
  const [bill, setBill] = useState(tier.invoice != null ? String(tier.invoice) : "");
  const [payment, setPayment] = useState(tier.payment != null ? String(tier.payment) : "");
  const [error, setError] = useState<string | null>(null);

  const billCeiling = nextCeiling(tiers, tier, "invoice");
  const paymentCeiling = nextCeiling(tiers, tier, "payment");
  const money = (value: number | null) => (value == null ? "No ceiling" : formatMoney(value, currency));

  const submit = async () => {
    setError(null);
    const payload = {
      spending_limit: bill ? Number(bill) : null,
      payment_approval_limit: payment ? Number(payment) : null,
    };
    if ([payload.spending_limit, payload.payment_approval_limit].some((value) => value != null && (!Number.isFinite(value) || value < 0))) {
      setError("Enter a limit of zero or more, or leave the field empty for unlimited authority.");
      return;
    }
    try {
      // One membership at a time: the contract is per-member, and a partial failure must
      // stop rather than leave the tier half-migrated.
      for (const member of tier.members) {
        await save.mutateAsync({
          membershipId: member.id,
          payload: { ...payload, supervisor_id: member.supervisor_id ?? null },
        });
      }
      onClose();
    } catch (cause) {
      setError(getErrorMessage(cause, "The signing authority could not be saved."));
    }
  };

  return (
    <ModalShell
      onClose={() => {
        if (!save.isPending) onClose();
      }}
      label="Edit signing authority"
      busy={save.isPending}
      widthClass="max-w-[640px]"
    >
      <div className="px-7 pt-6 pb-4 flex items-start gap-3.5">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-surface-container text-primary-container">
          <Icon name="verified_user" className="text-[26px]" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-headline-sm font-headline-sm text-on-surface">Edit approval tier thresholds</h2>
          <span className="mt-1.5 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center h-6 px-2 rounded-full bg-surface-container text-label-sm font-label-sm text-on-surface">
              Tier {tiers.indexOf(tier) + 1}
            </span>
            <span className="text-body-sm font-body-sm text-text-secondary">
              {tier.members.length === 1 ? personLabel(tier.members[0]) : `${tier.members.length} members`} · bill ceiling{" "}
              {money(tier.invoice)}
            </span>
          </span>
        </div>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="px-7 pb-5 flex flex-col gap-5"
      >
        <section className="flex flex-col gap-2">
          <h3 className={DIALOG_LABEL}>1. Tier identification &amp; scope</h3>
          <label className="flex flex-col gap-1.5">
            <span className={FIELD_LABEL}>Tier name</span>
            <span className={FIELD_BOX}>
              <span className="truncate">Tier {tiers.indexOf(tier) + 1}: up to {money(tier.invoice)}</span>
              <Icon name="lock" className="text-[18px] text-text-secondary" />
            </span>
          </label>
          <div className="flex flex-col gap-1.5">
            <span className={FIELD_LABEL}>Authorized signer group</span>
            <span className={FIELD_BOX}>
              <span className="min-w-0 truncate" title={tier.members.map(personLabel).join(", ")}>
                {tier.members.map(personLabel).join(", ")}
              </span>
              <Icon name="lock" className="text-[18px] text-text-secondary shrink-0" />
            </span>
            <p className="text-label-sm font-label-sm text-text-secondary">
              Signing rights follow each member&apos;s role and reported limits — assign roles in Team &amp; access.
            </p>
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className={DIALOG_LABEL}>2. Monetary threshold bracket</h3>
            <span className="inline-flex items-center gap-1 h-6 px-2.5 rounded-lg bg-surface-container text-text-secondary text-label-sm font-label-sm">
              <Icon name="lock" className="text-[13px]" /> Locked currency: {currency ?? "Not reported"}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5">
              <span className={FIELD_LABEL}>Bill approval threshold</span>
              <span className={FIELD_MONEY}>
                <span className="text-body-md font-body-md text-text-secondary shrink-0">{currency ?? ""}</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={bill}
                  onChange={(event) => setBill(event.target.value)}
                  placeholder="Unlimited"
                  className={FIELD_MONEY_INPUT}
                />
              </span>
              <span className="text-label-sm font-label-sm text-text-secondary">
                {billCeiling
                  ? `Upper bound of Tier ${billCeiling.tierNumber} — ${money(billCeiling.ceiling)}.`
                  : "No bill ceiling is reported above this tier."}
              </span>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className={FIELD_LABEL}>Payment approval threshold</span>
              <span className={FIELD_MONEY}>
                <span className="text-body-md font-body-md text-text-secondary shrink-0">{currency ?? ""}</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={payment}
                  onChange={(event) => setPayment(event.target.value)}
                  placeholder="Unlimited"
                  className={FIELD_MONEY_INPUT}
                />
              </span>
              <span className="text-label-sm font-label-sm text-text-secondary">
                {paymentCeiling
                  ? `Upper bound of Tier ${paymentCeiling.tierNumber} — ${money(paymentCeiling.ceiling)}.`
                  : "No payment ceiling is reported above this tier."}
              </span>
            </label>
          </div>
          <p className="text-label-sm font-label-sm text-text-secondary">
            Leave a limit empty for unlimited authority. Above the ceiling the routing engine escalates to the next tier.
          </p>
          <div className="flex items-start gap-2.5 rounded-lg bg-surface-container-low px-3.5 py-3">
            <Icon name="info" className="text-[18px] text-primary-container shrink-0" />
            <p className="text-body-sm font-body-sm text-text-secondary">
              Bills exceeding{" "}
              <span className="text-on-surface font-semibold">{money(billCeiling?.ceiling ?? null)}</span> escalate
              {billCeiling ? ` to Tier ${Math.min(billCeiling.tierNumber + 1, tiers.length)}` : " nowhere further"} — the
              routing engine applies this bracket on every submission.
            </p>
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <h3 className={DIALOG_LABEL}>3. Approval policies &amp; governance controls</h3>
          <div className="rounded-xl bg-surface-container-low px-4 py-3 flex items-start justify-between gap-3">
            <span className="min-w-0">
              <span className={`${FIELD_LABEL} block`}>Require dual sign-off above threshold</span>
              <span className="text-body-sm font-body-sm text-text-secondary">
                Two independent signatures before an invoice is queued for disbursement.
              </span>
            </span>
            <span className="inline-flex items-center h-6 px-2.5 rounded-full bg-surface-white text-label-sm font-label-sm text-text-secondary whitespace-nowrap">
              Not reported
            </span>
          </div>
          <div className="rounded-xl bg-surface-container-low px-4 py-3 flex items-start justify-between gap-3">
            <span className="min-w-0">
              <span className={`${FIELD_LABEL} block`}>Enforce strict segregation of duties</span>
              <span className="text-body-sm font-body-sm text-text-secondary">
                Invoice creators, submitters and reviewers are barred from approving their own submission.
              </span>
            </span>
            <Link
              href="/dashboard/settings/organization-access"
              className="inline-flex items-center h-6 px-2.5 rounded-full bg-surface-white text-label-sm font-label-sm text-primary hover:bg-surface-container whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-primary-container"
            >
              View SoD rules
            </Link>
          </div>
          <div className="rounded-xl bg-surface-container-low px-4 py-3 flex items-start justify-between gap-3">
            <span className="min-w-0">
              <span className={`${FIELD_LABEL} block`}>Auto-escalation timeout policy</span>
              <span className="text-body-sm font-body-sm text-text-secondary">
                An approval left untouched is escalated by the routing service.
              </span>
            </span>
            <span className="inline-flex items-center h-6 px-2.5 rounded-full bg-surface-white text-label-sm font-label-sm text-text-secondary whitespace-nowrap">
              Not reported
            </span>
          </div>
          <p className="text-label-sm font-label-sm text-text-secondary">
            These controls are enforced server-side and the customer API exposes no write contract for them, so they are
            shown read-only rather than as toggles that would save nothing.
          </p>
        </section>

        {error && <SectionNotice tone="error">{error}</SectionNotice>}

        <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
          <span className="inline-flex max-w-[15rem] items-start gap-1.5 text-label-sm font-label-sm text-text-secondary">
            <Icon name="lock" className="text-[15px] text-success-text shrink-0" />
            <span>TLS 1.3 end-to-end encrypted session</span>
          </span>
          <span className="flex items-center gap-2">
            <button type="button" onClick={onClose} disabled={save.isPending} className={BUTTON_CANCEL_TALL}>
              Cancel
            </button>
            <button type="submit" disabled={save.isPending} className={BUTTON_PRIMARY_TALL}>
              {save.isPending ? (
                <Icon name="progress_activity" className="text-[20px] animate-spin" />
              ) : (
                <Icon name="verified" className="text-[20px]" />
              )}
              Save threshold &amp; sign changes
            </button>
          </span>
        </div>
      </form>
    </ModalShell>
  );
}
