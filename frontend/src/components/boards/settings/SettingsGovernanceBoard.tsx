"use client";

/**
 * SET-06 — Approval rules and delegation (`Settings / Accounting`).
 *
 * Approved panel (Premium V3 Screen Review p41 upper): Rule name, Threshold
 * amount, Threshold currency, Approver role or group, Delegation start,
 * Delegation end — footer `Save approved rule`, `Review delegation`, `Cancel`.
 *
 * The save path is the real approval-rule create contract (`apRulesApi`); a
 * delegation window is only stated as configured when the delegation contract
 * returns one.
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { organizationAccessApi } from "@/api/organizationAccess";
import { useApprovalGroups, useApprovalRules, useCreateApprovalRule, useOrgMembers } from "@/hooks/useAP";
import { useAppStore } from "@/store/useAppStore";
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

const CURRENCIES = [
  { value: "GBP", label: "GBP" },
  { value: "USD", label: "USD" },
  { value: "EUR", label: "EUR" },
];

const APPROVER_OPTIONS = [
  { value: "role", label: "Finance manager (role)" },
  { value: "group", label: "Approval group" },
  { value: "user", label: "Named approver" },
];

export default function ApprovalRulesBoard() {
  const workspace = useAppStore((state) => state.activeWorkspace);
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState(workspace?.currency ?? "GBP");
  const [approverType, setApproverType] = useState("role");
  const [approverGroupId, setApproverGroupId] = useState("");
  const [approverUserId, setApproverUserId] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const rules = useApprovalRules();
  const groups = useApprovalGroups();
  const members = useOrgMembers();
  const create = useCreateApprovalRule();

  // The approval-rule contract carries no currency column: a threshold is in the
  // workspace currency. Offering another currency would save one thing and
  // display another, so the workspace currency is the only option.
  const workspaceCurrency = (workspace?.currency ?? "").toUpperCase();
  const currencyOptions = workspaceCurrency
    ? [{ value: workspaceCurrency, label: workspaceCurrency }]
    : CURRENCIES;
  // The workspace may load after this screen mounts. Until it does, the select
  // must not show a currency the contract cannot hold: the value shown is the
  // workspace's own currency as soon as it is known.
  const currencyValue = currencyOptions.some((option) => option.value === currency)
    ? currency
    : workspaceCurrency;
  const groupOptions = (Array.isArray(groups.data) ? groups.data : [])
    .filter((group) => Boolean(group?.id))
    .map((group) => ({ value: group.id, label: group.name || group.id }));
  const memberOptions = (Array.isArray(members.data) ? members.data : [])
    .filter((member) => Boolean(member?.user_id))
    .map((member) => ({
      value: member.user_id,
      label: member.invite_email || member.user_id,
    }));
  const delegations = useQuery({
    queryKey: ["org-access", "delegations"],
    queryFn: organizationAccessApi.delegations,
    staleTime: 60_000,
  });

  const ruleCount = Array.isArray(rules.data) ? rules.data.length : null;
  const delegationRows = Array.isArray(delegations.data) ? delegations.data : null;

  function submit() {
    const trimmed = name.trim();
    const numeric = Number(amount);
    if (!trimmed) return setMessage("Enter a rule name.");
    if (!Number.isFinite(numeric) || numeric < 0) return setMessage("Enter a threshold amount of zero or more.");
    // Only selections the contract can actually hold are sent. An unsupported
    // selection is refused with the reason, never saved as nothing.
    if (!workspaceCurrency) {
      return setMessage("The workspace currency is unavailable, so the threshold currency cannot be confirmed. Reload the workspace and try again.");
    }
    if (currencyValue !== workspaceCurrency) {
      return setMessage(`Approval thresholds are saved in the workspace currency (${workspaceCurrency}); a rule in ${currencyValue || "another currency"} cannot be stored on this contract.`);
    }
    if (approverType === "group" && !groupOptions.some((option) => option.value === approverGroupId)) {
      return setMessage("Choose an approval group that exists on this contract, or use a role.");
    }
    if (approverType === "user" && !memberOptions.some((option) => option.value === approverUserId)) {
      return setMessage("Choose a named approver who is a member of this workspace, or use a role.");
    }
    const payload = {
      name: trimmed,
      description: null,
      is_active: true,
      priority: (ruleCount ?? 0) + 1,
      scope: "bill" as const,
      min_amount: numeric,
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
      execution_mode: "sequential" as const,
      approver_type: approverType as "role" | "group" | "user",
      approver_id: approverType === "user" ? approverUserId : null,
      // `approver_role` is an organization role on the contract: it must be one
      // the routing engine can resolve, never a free label.
      approver_role: approverType === "role" ? "finance_manager" : null,
      approver_group_id: approverType === "group" ? approverGroupId : null,
      conditions: null,
      actions: null,
    };
    create.mutate(payload, {
      onSuccess: () => setMessage("The approved rule was saved."),
      onError: () => setMessage("The rule could not be saved."),
    });
  }

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Approval rules and delegation</h1>
          <p className="v3-page-sub">Complete the details, then review your changes.</p>
        </div>
      </div>

      <BoardPanel label="Approval rule">
        <FormGrid>
          <BoardInput label="Rule name" id="rule-name" value={name} onChange={setName} placeholder="High-value approvals" />
          <BoardInput label="Threshold amount" id="rule-amount" value={amount} onChange={setAmount} placeholder="5,000" type="number" />
          <BoardSelect label="Threshold currency" id="rule-currency" value={currencyValue} onChange={setCurrency} options={currencyOptions} />
          <BoardSelect label="Approver role or group" id="rule-approver" value={approverType} onChange={setApproverType} options={APPROVER_OPTIONS} />
          {approverType === "group" ? (
            <BoardSelect
              label="Approval group"
              id="rule-approver-group"
              value={approverGroupId}
              onChange={setApproverGroupId}
              options={groupOptions.length ? groupOptions : [{ value: "", label: "No approval groups on this contract" }]}
            />
          ) : null}
          {approverType === "user" ? (
            <BoardSelect
              label="Named approver"
              id="rule-approver-user"
              value={approverUserId}
              onChange={setApproverUserId}
              options={memberOptions.length ? memberOptions : [{ value: "", label: "No workspace members returned" }]}
            />
          ) : null}
          <BoardInput label="Delegation start" id="rule-start" value={start} onChange={setStart} placeholder="Optional" />
          <BoardInput label="Delegation end" id="rule-end" value={end} onChange={setEnd} placeholder="Optional" />
        </FormGrid>
        <div className="v3-board-form-grid">
          <ReadoutField
            label="Existing rules"
            value={ruleCount === null ? "Unavailable" : String(ruleCount)}
            note="Returned by the approval-rule contract"
          />
          <ReadoutField
            label="Approval groups"
            value={Array.isArray(groups.data) ? String(groups.data.length) : "Unavailable"}
            note="Returned by the approval-groups contract"
          />
        </div>
        {message ? (
          <p className="v3-board-field-note" role="status" style={{ margin: 0 }}>{message}</p>
        ) : null}
      </BoardPanel>

      <BoardFooter>
        <FooterLink href="/dashboard/settings">Cancel</FooterLink>
        <button
          type="button"
          className="v3-btn v3-btn--secondary v3-board-footer-btn"
          onClick={() =>
            setMessage(
              delegationRows === null
                ? "Delegation history is not available on this contract."
                : `${delegationRows.length} delegation window(s) returned by the contract.`,
            )
          }
        >
          Review delegation
        </button>
        <button
          type="button"
          className="v3-btn v3-btn--primary v3-board-footer-btn"
          onClick={submit}
          disabled={create.isPending}
        >
          {create.isPending ? "Saving…" : "Save approved rule"}
        </button>
      </BoardFooter>
    </BoardPage>
  );
}
