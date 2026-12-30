import assert from "node:assert/strict";
import test from "node:test";
import {
  decisionFailureKind,
  secondaryDecisionState,
  apSetupSteps,
  approvalDecisionState,
  decisionErrorGuidance,
  type ApprovalReadiness,
} from "./approvalReadiness.ts";

const ready = (over: Partial<ApprovalReadiness> = {}): ApprovalReadiness => ({
  currency: "USD",
  can_approve: true,
  can_manage_approval_setup: true,
  approval_ready: true,
  mfa_step_up_required: false,
  rules_configured: true,
  invoice: {
    configuration_status: "configured",
    workspace_authority_count: 1,
    caller_status: "ready",
    caller_authorities: [{ currency: "USD", limit_amount: "500.00" }],
  },
  payment: {
    configuration_status: "configured",
    workspace_authority_count: 1,
    caller_status: "ready",
    caller_authorities: [],
  },
  ...over,
});

test("a ready workspace shows no setup steps", () => {
  assert.deepEqual(apSetupSteps(ready(), { paymentsEnabled: true }), []);
});

test("rules_configured null is not read as false", () => {
  assert.deepEqual(apSetupSteps(ready({ rules_configured: null })), []);
  assert.equal(
    apSetupSteps(ready({ rules_configured: false })).some((s) => s.key === "rules"),
    true,
  );
});

test("payment setup appears only in a payments workspace", () => {
  const missingPayment = ready({
    payment: { configuration_status: "missing", workspace_authority_count: 0, caller_status: "missing_configuration", caller_authorities: [] },
  });
  assert.deepEqual(apSetupSteps(missingPayment), []);
  assert.equal(
    apSetupSteps(missingPayment, { paymentsEnabled: true }).some((s) => s.key === "payment_authority"),
    true,
  );
});

test("the configure link exists only for a caller who can manage setup", () => {
  const manager = apSetupSteps(ready({ rules_configured: false }))[0];
  assert.equal(manager.href, "/dashboard/settings/ap-rules");
  assert.equal(manager.actionLabel, "Configure approval rules");

  const other = apSetupSteps(ready({ rules_configured: false, can_manage_approval_setup: false }))[0];
  assert.equal(other.href, null);
  assert.equal(other.actionLabel, null);
  assert.match(other.body, /owner or admin/i);
});

test("a missing invoice authority is distinct from a caller without authority", () => {
  const notConfigured = approvalDecisionState(
    ready({
      can_approve: true,
      invoice: { configuration_status: "missing", workspace_authority_count: 0, caller_status: "missing_configuration", caller_authorities: [] },
    }),
  );
  assert.equal(notConfigured.allowed, false);
  assert.equal(notConfigured.block, "not_configured");
  assert.equal(notConfigured.actionLabel, "Configure approval rules");

  const noAuthority = approvalDecisionState(
    ready({
      can_approve: true,
      invoice: { configuration_status: "configured", workspace_authority_count: 2, caller_status: "no_authority", caller_authorities: [] },
    }),
  );
  assert.equal(noAuthority.block, "no_authority");
  assert.match(noAuthority.reason ?? "", /set or raise your limit/i);
});

test("an expired MFA step-up blocks approval with its own reason and destination", () => {
  const state = approvalDecisionState(ready({ mfa_step_up_required: true }));
  assert.equal(state.allowed, false);
  assert.equal(state.block, "mfa");
  assert.equal(state.href, "/dashboard/settings/security");
});

test("a caller without approval permission is told to contact an admin", () => {
  const state = approvalDecisionState(ready({ can_approve: false }));
  assert.equal(state.allowed, false);
  assert.equal(state.block, "permission");
  assert.equal(state.href, null);
  assert.match(state.reason ?? "", /permission/i);
});

test("a ready caller may open the decision controls", () => {
  assert.deepEqual(approvalDecisionState(ready()), {
    allowed: true,
    block: "none",
    reason: null,
    href: null,
    actionLabel: null,
  });
});

test("every published decision code maps to its own message", () => {
  const codes = [
    "AP_APPROVAL_CONFIGURATION_MISSING",
    "AP_APPROVAL_AUTHORITY_INSUFFICIENT",
    "AP_APPROVAL_SOD_DENIED",
    "AP_APPROVAL_VERSION_CONFLICT",
    "AP_APPROVAL_ALREADY_DECIDED",
    "AP_APPROVAL_SERVICE_UNAVAILABLE",
    "MFA_STEP_UP_REQUIRED",
  ];
  const titles = codes.map((code) => decisionErrorGuidance(code, { canManage: true }).title);
  assert.equal(new Set(titles).size, codes.length);
  for (const code of codes) assert.ok(decisionErrorGuidance(code).body.length > 20);
});

test("conflict and unavailable codes demand a re-read before another action", () => {
  assert.equal(decisionErrorGuidance("AP_APPROVAL_VERSION_CONFLICT").reload, true);
  assert.equal(decisionErrorGuidance("AP_APPROVAL_ALREADY_DECIDED").reload, true);
  assert.equal(decisionErrorGuidance("AP_APPROVAL_SERVICE_UNAVAILABLE").reload, true);
  assert.equal(decisionErrorGuidance("AP_APPROVAL_SOD_DENIED").reload, false);
});

test("a generic 403 is never reported as missing approval rules", () => {
  const generic = decisionErrorGuidance(null);
  assert.doesNotMatch(generic.body, /no approval limit/i);
  assert.doesNotMatch(generic.title, /setup/i);
  assert.match(generic.body, /owner or admin/i);
});

test("the configure CTA on a configuration error follows setup permission", () => {
  assert.equal(decisionErrorGuidance("AP_APPROVAL_CONFIGURATION_MISSING", { canManage: true }).href, "/dashboard/settings/ap-rules");
  assert.equal(decisionErrorGuidance("AP_APPROVAL_CONFIGURATION_MISSING", { canManage: false }).href, null);
});

test("reject and return stay available without monetary approval authority", () => {
  const noLimit = ready({
    can_approve: true,
    invoice: { configuration_status: "configured", workspace_authority_count: 1, caller_status: "no_authority", caller_authorities: [] },
  });
  assert.equal(approvalDecisionState(noLimit).allowed, false);
  assert.equal(secondaryDecisionState(noLimit).allowed, true);
});

test("reject and return still require a fresh step-up and the permission", () => {
  assert.equal(secondaryDecisionState(ready({ mfa_step_up_required: true })).allowed, false);
  assert.equal(secondaryDecisionState(ready({ can_approve: false })).allowed, false);
  assert.equal(secondaryDecisionState(ready()).allowed, true);
});

test("payment setup needs the authoritative payments capability", () => {
  const missingPayment = ready({
    payment: { configuration_status: "missing", workspace_authority_count: 0, caller_status: "missing_configuration", caller_authorities: [] },
  });
  assert.deepEqual(apSetupSteps(missingPayment), []);
  assert.deepEqual(apSetupSteps(missingPayment, { paymentsEnabled: false }), []);
  assert.equal(apSetupSteps(missingPayment, { paymentsEnabled: true }).some((s) => s.key === "payment_authority"), true);
});

test("a transport failure is never reported as a permission error", () => {
  assert.equal(decisionFailureKind(new Error("socket hang up")), "network");
  assert.equal(
    decisionFailureKind({ response: { status: 403, data: {} } }),
    "permission",
  );
  assert.equal(
    decisionFailureKind({ response: { status: 409, data: { detail: { code: "AP_APPROVAL_ALREADY_DECIDED" } } } }),
    "typed",
  );
});
