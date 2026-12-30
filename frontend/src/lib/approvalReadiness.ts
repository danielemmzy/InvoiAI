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
      href: canManage ? RULES_HREF : null,
      actionLabel: canManage ? "Configure approval rules" : null,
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
      href: canManage ? RULES_HREF : null,
      actionLabel: canManage ? "Configure approval rules" : null,
    });
  }

  return steps;
}

export type DecisionBlock = "none" | "permission" | "no_authority" | "not_configured" | "mfa";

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
): DecisionState {
  const target = readiness;
  const href = target?.can_manage_approval_setup ? RULES_HREF : null;
  const configureLabel = href ? "Configure approval rules" : null;
  const permissionAllowed = clearance?.canApprove ?? target?.can_approve ?? false;

  if (!target) {
    return permissionAllowed
      ? { allowed: true, block: "none", reason: null, href: null, actionLabel: null }
      : {
          allowed: false,
          block: "permission",
          reason: clearance?.isAdmin
            ? "You do not have approval permission for this workspace."
            : "Ask a workspace owner or admin to give you approval permission.",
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
      href: "/dashboard/settings/security",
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
): { allowed: boolean; reason: string | null } {
  if (!readiness) return { allowed: false, reason: null };
  if (readiness.mfa_step_up_required) {
    return {
      allowed: false,
      reason: "Verify your authenticator again to return or reject an invoice. Your place in the queue is kept.",
    };
  }
  if (!readiness.can_approve) {
    return { allowed: false, reason: "You do not have permission to act on approvals in this workspace." };
  }
  return { allowed: true, reason: null };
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
  const rulesHref = canManage ? RULES_HREF : null;
  switch (code) {
    case "AP_APPROVAL_CONFIGURATION_MISSING":
      return {
        title: "Approval setup is not finished",
        body: canManage
          ? "No approval limit is set for invoices in this workspace yet."
          : "No approval limit is set for invoices in this workspace yet. Ask a workspace owner or admin to set it up.",
        reload: true,
        href: rulesHref,
        actionLabel: rulesHref ? "Configure approval rules" : null,
      };
    case "AP_APPROVAL_AUTHORITY_INSUFFICIENT":
      return {
        title: "This invoice is outside your approval limit",
        body: "Your approval limit does not cover this amount or currency. Ask a workspace owner or admin to set or raise your limit.",
        reload: true,
        href: rulesHref,
        actionLabel: rulesHref ? "Configure approval rules" : null,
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
        href: "/dashboard/settings/security",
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
