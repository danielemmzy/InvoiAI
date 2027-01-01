/**
 * AP approval readiness — the read model `GET /api/v2/approvals/readiness`
 * returns, and the exact words each state is allowed to say.
 *
 * Readiness is advisory. It never grants a permission, never widens a limit and
 * never decides that a particular invoice may be approved: the decision route
 * re-checks permission, authority, MFA freshness and segregation of duties.
 * A missing configuration is reported only when the server says the
 * organization's authority set is empty — a 403 is never read as "no rules".
 */

export type CallerStatus = "ready" | "no_authority" | "missing_configuration";
export type ConfigurationStatus = "configured" | "missing";

export interface AuthorityLimit {
  currency: string;
  limit_amount: string;
  can_self_approve?: boolean;
  effective_from?: string | null;
  effective_until?: string | null;
}

export interface TypeReadiness {
  configuration_status: ConfigurationStatus;
  workspace_authority_count: number;
  caller_status: CallerStatus;
  caller_authorities: AuthorityLimit[];
}

export interface ApprovalReadiness {
  currency: string | null;
  can_approve: boolean;
  can_manage_approval_setup: boolean;
  approval_ready: boolean;
  mfa_step_up_required: boolean;
  rules_configured: boolean | null;
  invoice: TypeReadiness;
  payment: TypeReadiness;
}

export type SetupKey = "rules" | "invoice_authority" | "payment_authority";

export interface SetupStep {
  key: SetupKey;
  title: string;
  body: string;
  /** Exact settings area the caller can manage, or null when they cannot. */
  href: string | null;
  actionLabel: string | null;
}

const RULES_HREF = "/dashboard/settings/ap-rules";
/**
 * Approval authority (limits and tiers) is managed on the Team, Access &
 * Approval Groups screen — not on the rules page. A limit gap sends the operator
 * to the screen that can actually set a limit.
 */
const AUTHORITY_HREF = "/dashboard/settings/organization-access";
const AUTHORITY_LABEL = "Set up approval limits";

/**
 * Read a readiness body defensively. Anything that is not the published shape —
 * an array, `null`, a half-answer — is reported as "not known" rather than
 * taken apart field by field. A read that did not answer must never be turned
 * into "no rules are configured" and must never crash the decision screen.
 */
function readAuthorityLimit(value: unknown): AuthorityLimit | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const limit = row.limit_amount;
  if (typeof row.currency !== "string") return null;
  if (typeof limit !== "string" && typeof limit !== "number") return null;
  return {
    currency: row.currency,
    limit_amount: String(limit),
    can_self_approve: row.can_self_approve === true,
    effective_from: typeof row.effective_from === "string" ? row.effective_from : null,
    effective_until: typeof row.effective_until === "string" ? row.effective_until : null,
  };
}

const CALLER_STATUSES = new Set<string>(["ready", "no_authority", "missing_configuration"]);
const CONFIGURATION_STATUSES = new Set<string>(["configured", "missing"]);

function readTypeReadiness(value: unknown): TypeReadiness | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const type = value as Record<string, unknown>;
  // An unknown status is not a status: the screen would read it as "ready" by
  // falling through every branch, so it is refused here instead.
  if (typeof type.caller_status !== "string" || !CALLER_STATUSES.has(type.caller_status)) return null;
  if (typeof type.configuration_status !== "string" || !CONFIGURATION_STATUSES.has(type.configuration_status)) {
    return null;
  }
  const authorities = type.caller_authorities;
  // The authority rows are rendered straight into the limit label, so a
  // non-list or a malformed row is a half-answer: not known, never a crash.
  if (!Array.isArray(authorities)) return null;
  const limits: AuthorityLimit[] = [];
  for (const raw of authorities) {
    const limit = readAuthorityLimit(raw);
    if (!limit) return null;
    limits.push(limit);
  }
  return {
    configuration_status: type.configuration_status as ConfigurationStatus,
    workspace_authority_count:
      typeof type.workspace_authority_count === "number" ? type.workspace_authority_count : 0,
    caller_status: type.caller_status as CallerStatus,
    caller_authorities: limits,
  };
}

export function readApprovalReadiness(value: unknown): ApprovalReadiness | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  const invoice = readTypeReadiness(candidate.invoice);
  const payment = readTypeReadiness(candidate.payment);
  if (!invoice || !payment) return null;
  // Every gate the screen switches on is checked here. A missing or wrongly
  // typed flag is an unanswered read, not a silent `false` on the decision.
  if (typeof candidate.can_approve !== "boolean") return null;
  if (typeof candidate.can_manage_approval_setup !== "boolean") return null;
  if (typeof candidate.mfa_step_up_required !== "boolean") return null;
  const rules = candidate.rules_configured;
  if (rules !== null && rules !== undefined && typeof rules !== "boolean") return null;
  // Every flag the screen reads must be present and boolean; a missing or
  // string "true" is an unanswered read, never a permission.
  if (typeof candidate.approval_ready !== "boolean") return null;
  return {
    currency: typeof candidate.currency === "string" ? candidate.currency : null,
    can_approve: candidate.can_approve,
    can_manage_approval_setup: candidate.can_manage_approval_setup,
    approval_ready: candidate.approval_ready,
    mfa_step_up_required: candidate.mfa_step_up_required,
    rules_configured: typeof rules === "boolean" ? rules : null,
    invoice,
    payment,
  };
}

/**
 * The setup checklist shown after a business workspace is created and on the
 * dashboard. Only states the server actually reported are listed, and the CTA
 * exists only for a caller who can manage approval setup — everyone else is
 * told who has to act instead of being handed a dead button.
 */
export function apSetupSteps(
  readiness: ApprovalReadiness | null | undefined,
  options: { paymentsEnabled?: boolean } = {},
): SetupStep[] {
  if (!readiness) return [];
  const steps: SetupStep[] = [];
  const canManage = readiness.can_manage_approval_setup === true;
  const contact = "Ask a workspace owner or admin to set this up.";

  if (readiness.rules_configured === false) {
    steps.push({
      key: "rules",
      title: "Set up approval rules",
      body: canManage
        ? "Choose how invoices are routed for approval in this workspace."
        : `Approval rules are not set up yet. ${contact}`,
      href: canManage ? RULES_HREF : null,
      actionLabel: canManage ? "Configure approval rules" : null,
    });
  }

  if (readiness.invoice.configuration_status === "missing") {
    steps.push({
      key: "invoice_authority",
      title: "Add invoice approval authority",
      body: canManage
        ? "Nobody can approve an invoice until an approval limit is set for this workspace."
        : `No invoice approval limits are set yet. ${contact}`,
      href: canManage ? AUTHORITY_HREF : null,
      actionLabel: canManage ? AUTHORITY_LABEL : null,
    });
  }

  // Payment setup is shown only when the workspace has an authoritative
  // payments capability (the caller's own `payments:authorize` grant), never
  // from an assumption about the workspace.
  if (options.paymentsEnabled === true && readiness.payment.configuration_status === "missing") {
    steps.push({
      key: "payment_authority",
      title: "Add payment approval authority",
      body: canManage
        ? "Payments need their own approval limits before they can be approved."
        : `No payment approval limits are set yet. ${contact}`,
      href: canManage ? AUTHORITY_HREF : null,
      actionLabel: canManage ? AUTHORITY_LABEL : null,
    });
  }

  return steps;
}

export type DecisionBlock = "none" | "permission" | "no_authority" | "not_configured" | "mfa" | "unknown";

export interface DecisionState {
  allowed: boolean;
  block: DecisionBlock;
  /** Customer-readable explanation for the blocked state. */
  reason: string | null;
  href: string | null;
  actionLabel: string | null;
}

/**
 * Whether this caller may open the approve/reject controls for an invoice, and
 * if not, what to say and where they can go. The count of rows in the queue is
 * never a permission to approve one of them.
 */
export function approvalDecisionState(
  readiness: ApprovalReadiness | null | undefined,
  clearance?: { canApprove?: boolean; isAdmin?: boolean } | null,
  options: { loading?: boolean } = {},
): DecisionState {
  const target = readiness;
  // A missing or insufficient limit is fixed on the authority screen, not the
  // rules screen: that is where an approval limit is actually set.
  const href = target?.can_manage_approval_setup ? AUTHORITY_HREF : null;
  const configureLabel = href ? AUTHORITY_LABEL : null;
  const permissionAllowed = clearance?.canApprove ?? target?.can_approve ?? false;

  if (!target) {
    if (permissionAllowed) {
      return { allowed: true, block: "none", reason: null, href: null, actionLabel: null };
    }
    // A readiness read that has not answered is not a permission answer: the
    // screen says it does not know yet instead of claiming access was refused.
    return {
      allowed: false,
      block: "unknown",
      reason: options.loading
        ? "Checking your approval authority for this workspace…"
        : "We could not check your approval authority for this workspace. Reload to try again — nothing has been decided.",
      href: null,
      actionLabel: null,
    };
  }

  if (target.invoice.caller_status === "missing_configuration") {
    return {
      allowed: false,
      block: "not_configured",
      reason: target.can_manage_approval_setup
        ? "No invoice approval limits are set for this workspace yet."
        : "No invoice approval limits are set yet. Ask a workspace owner or admin to set them up.",
      href,
      actionLabel: configureLabel,
    };
  }

  if (target.invoice.caller_status === "no_authority") {
    return {
      allowed: false,
      block: "no_authority",
      reason:
        "This workspace has approval limits, but none covers you for this approval. Ask a workspace owner or admin to set or raise your limit.",
      href,
      actionLabel: configureLabel,
    };
  }

  if (target.mfa_step_up_required) {
    return {
      allowed: false,
      block: "mfa",
      reason: "Verify your authenticator again to approve an invoice. Your place in the queue is kept.",
      // The step-up challenge itself. The security settings page only reports
      // whether a factor is enrolled; it cannot verify one.
      href: "/mfa?step_up=1",
      actionLabel: "Verify authenticator",
    };
  }

  if (!target.can_approve) {
    return {
      allowed: false,
      block: "permission",
      reason: "You do not have permission to approve invoices in this workspace.",
      href: null,
      actionLabel: null,
    };
  }

  return { allowed: true, block: "none", reason: null, href: null, actionLabel: null };
}

/**
 * Reject and return-for-correction are not monetary approvals: they must stay
 * available to a caller who has approval permission and a fresh step-up even
 * when no approval limit covers them. The decision route still enforces the
 * backend permission, the exact step and the MFA policy.
 */
export function secondaryDecisionState(
  readiness: ApprovalReadiness | null | undefined,
): { allowed: boolean; block: DecisionBlock; reason: string | null } {
  if (!readiness) {
    return {
      allowed: false,
      block: "unknown",
      reason: "We could not check whether you may return or reject this invoice. Reload to try again — nothing has been decided.",
    };
  }
  if (readiness.mfa_step_up_required) {
    return {
      allowed: false,
      block: "mfa",
      reason: "Verify your authenticator again to return or reject an invoice. Your place in the queue is kept.",
    };
  }
  if (!readiness.can_approve) {
    return {
      allowed: false,
      block: "permission",
      reason: "You do not have permission to act on approvals in this workspace.",
    };
  }
  return { allowed: true, block: "none", reason: null };
}

/** Guidance for a request that never reached the service. */
export const NETWORK_FAILURE_GUIDANCE: ErrorGuidance = {
  title: "Could not reach the approval service",
  body: "Your note and this step were kept. Check your connection, then confirm again once the current state is known.",
  reload: true,
  href: null,
  actionLabel: "Reload queue",
};

export interface ErrorGuidance {
  title: string;
  body: string;
  /** True when the screen must re-read authoritative state before another action. */
  reload: boolean;
  href: string | null;
  actionLabel: string | null;
}

/**
 * Every published decision code, mapped to its own message. A generic 403 is
 * never turned into "approval rules are missing".
 */
export function decisionErrorGuidance(
  code: string | null | undefined,
  options: { canManage?: boolean } = {},
): ErrorGuidance {
  const canManage = options.canManage === true;
  const authorityHref = canManage ? AUTHORITY_HREF : null;
  switch (code) {
    case "AP_APPROVAL_CONFIGURATION_MISSING":
      return {
        title: "Approval setup is not finished",
        body: canManage
          ? "No approval limit is set for invoices in this workspace yet."
          : "No approval limit is set for invoices in this workspace yet. Ask a workspace owner or admin to set it up.",
        reload: true,
        href: authorityHref,
        actionLabel: authorityHref ? AUTHORITY_LABEL : null,
      };
    case "AP_APPROVAL_AUTHORITY_INSUFFICIENT":
      return {
        title: "This invoice is outside your approval limit",
        body: "Your approval limit does not cover this amount or currency. Ask a workspace owner or admin to set or raise your limit.",
        reload: true,
        href: authorityHref,
        actionLabel: authorityHref ? AUTHORITY_LABEL : null,
      };
    case "AP_APPROVAL_SOD_DENIED":
      return {
        title: "You cannot approve your own entry",
        body: "Segregation of duties does not allow this decision. Another approver has to make it.",
        reload: false,
        href: null,
        actionLabel: null,
      };
    case "AP_APPROVAL_VERSION_CONFLICT":
      return {
        title: "This invoice changed",
        body: "The amount, supplier or currency changed after it was routed, so the decision was not recorded. Reload the invoice and route it again.",
        reload: true,
        href: null,
        actionLabel: "Reload invoice",
      };
    case "AP_APPROVAL_ALREADY_DECIDED":
      return {
        title: "This step was already decided",
        body: "The approval queue moved on. The current state is shown below — the decision was not repeated.",
        reload: true,
        href: null,
        actionLabel: "Reload queue",
      };
    case "AP_APPROVAL_SERVICE_UNAVAILABLE":
      return {
        title: "Approval service is unavailable",
        body: "Your note and this step were kept. Check the current state, then try again.",
        reload: true,
        href: null,
        actionLabel: "Retry",
      };
    case "MFA_STEP_UP_REQUIRED":
      return {
        title: "Verify your authenticator again",
        body: "Approving needs a fresh two-step verification. You will come back to this same invoice.",
        reload: false,
        href: "/mfa?step_up=1",
        actionLabel: "Verify authenticator",
      };
    default:
      return {
        title: "You cannot record a decision on this invoice",
        body: "Your workspace role does not allow this action. Ask a workspace owner or admin for access.",
        reload: false,
        href: null,
        actionLabel: null,
      };
  }
}

/** `£500.00 · USD` style label for the caller's own authority rows. */
/** Read the machine-readable failure code from a decision response. */
export function decisionErrorCode(error: unknown): string | null {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  if (detail && typeof detail === "object" && "code" in detail) {
    const code = (detail as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return null;
}

/**
 * Classify a failed decision so a transport failure is never reported as a
 * permission problem (and the other way round).
 */
export type DecisionFailureKind = "network" | "permission" | "typed";

export function decisionFailureKind(error: unknown): DecisionFailureKind {
  const response = (error as { response?: { status?: number } } | undefined)?.response;
  if (!response) return "network";
  const code = decisionErrorCode(error);
  if (!code && (response.status === 403 || response.status === 401)) return "permission";
  return "typed";
}

/**
 * The (status, code) pairs the backend publishes as a refusal with no effect.
 *
 * Each one is a guard the route returns *before* the decision is written —
 * permission, authority, segregation of duties, a configuration gap, a version
 * that has moved on and a step that was already decided — or the MFA step-up
 * that gates the route. The status is part of the pair because the contract
 * publishes both: `AP_APPROVAL_CONFIGURATION_MISSING` is a 409 conflict, the
 * authority, segregation and MFA guards are 403.
 *
 * `AP_APPROVAL_SERVICE_UNAVAILABLE` is deliberately absent: a 503 says the store
 * failed, and it may have committed first. This list is the published contract
 * (`ap-approval-decision-attempt.md`), not a guess: no pair outside it may
 * release the lock on an unresolved attempt, and no backend field is invented
 * here.
 */
const DEFINITIVE_REFUSALS: ReadonlyArray<readonly [number, string]> = [
  [409, "AP_APPROVAL_VERSION_CONFLICT"],
  [409, "AP_APPROVAL_ALREADY_DECIDED"],
  [409, "AP_APPROVAL_CONFIGURATION_MISSING"],
  [403, "AP_APPROVAL_AUTHORITY_INSUFFICIENT"],
  [403, "AP_APPROVAL_SOD_DENIED"],
  [403, "MFA_STEP_UP_REQUIRED"],
];

/** The statuses that mean the request was never processed, whatever code it carries. */
const NOT_PROCESSED_STATUS = new Set([408, 429]);

/**
 * Whether the server definitively refused this exact decision attempt.
 *
 * A status alone proves nothing about what was written: a 4xx may come from
 * anything in front of the route, and the decision may already have been
 * recorded by the time the response was produced. So the answer has to be the
 * server's own typed statement that this attempt had no effect, and the status
 * and the code have to be the pair the contract publishes:
 *
 *   - no response at all (a timeout, an aborted request, a dropped connection)
 *     is not a refusal — the write may still have landed;
 *   - a 5xx is not a refusal — the service may have committed before it failed;
 *   - a 408 or 429 is a request that was not processed, not a decision refused,
 *     even when a published code is present in its body;
 *   - a 4xx with no published code — an unauthenticated 401, a bare 403 or 404,
 *     a validation 422 — is not published as a no-effect answer, so it is not
 *     treated as one;
 *   - a published code on a status the contract does not publish it with is not
 *     that refusal either: the pair is what the backend proves.
 *
 * The outcome stays unknown and the step stays locked until the record itself
 * answers. This is a statement about this exact attempt only.
 */
export function decisionRefusalIsDefinitive(error: unknown): boolean {
  const response = (error as { response?: { status?: number } } | undefined)?.response;
  const status = response?.status;
  if (typeof status !== "number") return false;
  if (status < 400 || status >= 500) return false;
  if (NOT_PROCESSED_STATUS.has(status)) return false;
  const code = decisionErrorCode(error);
  if (typeof code !== "string") return false;
  return DEFINITIVE_REFUSALS.some(([publishedStatus, publishedCode]) =>
    publishedStatus === status && publishedCode === code,
  );
}

/**
 * What the decision route says about the exact attempt it was given.
 *
 * `committed` is this attempt's first success; `replayed` is the same attempt
 * answered again after a lost response — the route calls no engine, writes no
 * history and makes no second financial effect. Either is the server's own
 * statement that the decision is recorded, and both settle the lock.
 */
export type AttemptOutcome = "committed" | "replayed";

export const ATTEMPT_OUTCOME_HEADER = "X-Approval-Attempt-Outcome";

/**
 * Read the outcome the route reported, from the response headers the BFF relays
 * unchanged. A header that is missing or names something else is not an
 * outcome, and the record's own answer is then the only thing that settles.
 */
export function readAttemptOutcome(headers: unknown): AttemptOutcome | null {
  let raw: unknown = null;
  try {
    if (headers && typeof (headers as { get?: unknown }).get === "function") {
      raw = (headers as { get: (name: string) => unknown }).get(ATTEMPT_OUTCOME_HEADER);
    }
    if (raw == null && headers && typeof headers === "object") {
      const bag = headers as Record<string, unknown>;
      raw = bag[ATTEMPT_OUTCOME_HEADER] ?? bag[ATTEMPT_OUTCOME_HEADER.toLowerCase()];
    }
  } catch {
    return null;
  }
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  return value === "committed" || value === "replayed" ? value : null;
}

/** `£500.00 · USD` style label for the caller's own authority rows. */
export function authorityLabel(limits: AuthorityLimit[] | undefined): string {
  if (!limits || limits.length === 0) return "";
  return limits
    .map((limit) => {
      const window = limit.effective_until ? ` until ${limit.effective_until.slice(0, 10)}` : "";
      return `${limit.currency} ${limit.limit_amount}${window}`;
    })
    .join(" · ");
}
