import assert from "node:assert/strict";
import test from "node:test";
import {
  decisionFailureKind,
  secondaryDecisionState,
  apSetupSteps,
  approvalDecisionState,
  decisionErrorGuidance,
  readApprovalReadiness,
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
  assert.equal(notConfigured.actionLabel, "Set up approval limits");
  // A limit gap is fixed on the authority screen, not the rules screen.
  assert.equal(notConfigured.href, "/dashboard/settings/organization-access");

  const noAuthority = approvalDecisionState(
    ready({
      can_approve: true,
      invoice: { configuration_status: "configured", workspace_authority_count: 2, caller_status: "no_authority", caller_authorities: [] },
    }),
  );
  assert.equal(noAuthority.block, "no_authority");
  assert.match(noAuthority.reason ?? "", /set or raise your limit/i);
  assert.equal(noAuthority.href, "/dashboard/settings/organization-access");
});

test("an expired MFA step-up blocks approval with its own reason and destination", () => {
  const state = approvalDecisionState(ready({ mfa_step_up_required: true }));
  assert.equal(state.allowed, false);
  assert.equal(state.block, "mfa");
  // The step-up challenge itself, not a read-only status page that cannot verify.
  assert.equal(state.href, "/mfa?step_up=1");
  assert.equal(decisionErrorGuidance("MFA_STEP_UP_REQUIRED").href, "/mfa?step_up=1");
});

test("every setup link is a screen that can actually do the work", () => {
  // Rules live on the rules screen; approval limits and tier authority live on
  // the Team, Access & Approval Groups screen. A link that only opens a rules
  // page would not be able to set a limit.
  const steps = apSetupSteps(
    ready({
      rules_configured: false,
      invoice: { configuration_status: "missing", workspace_authority_count: 0, caller_status: "missing_configuration", caller_authorities: [] },
      payment: { configuration_status: "missing", workspace_authority_count: 0, caller_status: "missing_configuration", caller_authorities: [] },
    }),
    { paymentsEnabled: true },
  );
  assert.equal(steps.length, 3);
  const byKey = Object.fromEntries(steps.map((step) => [step.key, step]));
  assert.equal(byKey.rules.href, "/dashboard/settings/ap-rules");
  assert.equal(byKey.invoice_authority.href, "/dashboard/settings/organization-access");
  assert.equal(byKey.payment_authority.href, "/dashboard/settings/organization-access");
  for (const code of [
    "AP_APPROVAL_CONFIGURATION_MISSING",
    "AP_APPROVAL_AUTHORITY_INSUFFICIENT",
    "MFA_STEP_UP_REQUIRED",
  ]) {
    const href = decisionErrorGuidance(code, { canManage: true }).href;
    assert.ok(
      href === "/dashboard/settings/organization-access" || href === "/mfa?step_up=1",
      href ?? "null",
    );
  }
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
  assert.equal(decisionErrorGuidance("AP_APPROVAL_CONFIGURATION_MISSING", { canManage: true }).href, "/dashboard/settings/organization-access");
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

test("a readiness body that is not the published shape is not an answer", () => {
  // The queue mock in the neighbouring spec answers `[]` for readiness. That is
  // a read that did not answer — never "no rules configured" and never a crash.
  assert.equal(readApprovalReadiness([]), null);
  assert.equal(readApprovalReadiness(null), null);
  assert.equal(readApprovalReadiness(undefined), null);
  assert.equal(readApprovalReadiness({}), null);
  assert.equal(readApprovalReadiness({ invoice: {} }), null);

  // A half-answer: the authority list the limit label renders from is not a
  // list of rows, or a gate the screen switches on is missing.
  const broken = ready();
  assert.equal(
    readApprovalReadiness({ ...broken, invoice: { ...broken.invoice, caller_authorities: "USD" } }),
    null,
  );
  assert.equal(
    readApprovalReadiness({ ...broken, invoice: { ...broken.invoice, caller_authorities: [null] } }),
    null,
  );
  assert.equal(readApprovalReadiness({ ...broken, can_approve: "yes" }), null);
  assert.equal(readApprovalReadiness({ ...broken, mfa_step_up_required: undefined }), null);
  assert.equal(readApprovalReadiness({ ...broken, payment: [] }), null);
  // An unknown status would fall through every branch and read as "ready".
  assert.equal(
    readApprovalReadiness({ ...broken, invoice: { ...broken.invoice, caller_status: "allowed" } }),
    null,
  );
  assert.equal(
    readApprovalReadiness({ ...broken, invoice: { ...broken.invoice, configuration_status: "maybe" } }),
    null,
  );
  assert.equal(readApprovalReadiness({ ...broken, approval_ready: "true" }), null);

  // A valid body reads back as the typed record, with the authority rows
  // normalised so every field the label touches is present.
  const parsed = readApprovalReadiness(ready());
  assert.ok(parsed);
  assert.equal(parsed.can_approve, true);
  assert.equal(parsed.invoice.caller_status, "ready");
  assert.deepEqual(parsed.invoice.caller_authorities, [
    {
      currency: "USD",
      limit_amount: "500.00",
      can_self_approve: false,
      effective_from: null,
      effective_until: null,
    },
  ]);
  // `rules_configured: null` is a real server answer, not a missing one.
  assert.equal(readApprovalReadiness({ ...broken, rules_configured: null })?.rules_configured, null);
});

test("an unanswered readiness read never claims a permission refusal", () => {
  const state = approvalDecisionState(null);
  assert.equal(state.allowed, false);
  assert.equal(state.block, "unknown");
  assert.doesNotMatch(state.reason ?? "", /owner or admin/i);
  assert.match(state.reason ?? "", /could not check/i);

  const loading = approvalDecisionState(null, null, { loading: true });
  assert.equal(loading.block, "unknown");
  assert.match(loading.reason ?? "", /checking/i);

  // The same for the secondary actions.
  const secondary = secondaryDecisionState(null);
  assert.equal(secondary.allowed, false);
  assert.equal(secondary.block, "unknown");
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
