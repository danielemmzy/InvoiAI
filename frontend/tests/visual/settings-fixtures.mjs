/**
 * Fixtures for the General Settings frames (account, organization, team).
 *
 * The organization record is answered in the real `GET /organization-settings`
 * shape: `{ organization, settings, permissions }`. Values are the approved
 * frames' own sample values so the comparison measures the design; nothing here
 * is served outside the Playwright context.
 */

export const organizationSettings = {
  organization: {
    id: "ORG-88412",
    name: "Acme Global Holdings Inc.",
    slug: "acme-global",
    plan: "enterprise",
    industry: "manufacturing",
    company_size: "enterprise",
    country: "US",
    currency: "USD",
    tax_id: null,
    logo_url: null,
    website: null,
  },
  settings: {
    default_currency: "USD",
    supported_currencies: ["USD", "EUR", "GBP"],
    timezone: "America/New_York",
    fiscal_year_start_month: 1,
    date_format: "MM/DD/YYYY",
    number_format: "1,234.56",
    default_language: "en",
    auto_analyze: true,
    ocr_language: "eng",
    default_industry: "manufacturing",
    supported_document_types: ["invoice", "credit_note"],
    duplicate_threshold: 0.9,
    duplicate_window_days: 30,
    duplicate_amount_tolerance: 0.01,
    fraud_sensitivity: "medium",
    auto_reject_fraud_score: 90,
    fraud_alert_email: null,
    auto_create_vendors: false,
    vendor_match_threshold: 0.85,
    require_vendor_verification: true,
    ai_enabled: true,
    ai_model_preference: "default",
    ai_temperature: 0.2,
    enable_embeddings: true,
    copilot_enabled: true,
    copilot_memory_days: 30,
    copilot_max_context_docs: 8,
    analytics_enabled: true,
    analytics_retention_months: 24,
    email_notifications: true,
    notification_email: null,
    slack_webhook_url: null,
    outbound_webhook_url: null,
    brand_color: null,
    custom_domain: null,
    sso_provider: null,
    sso_config: {},
    policy_settings: {},
  },
  permissions: ["settings:update", "ap:approve", "ap:pay"],
};

/** Eight active members plus one pending invitation, as the team frame counts. */
export function teamMembers() {
  const roles = ["admin", "approver", "ap_member", "ap_member", "approver", "ap_member", "ap_member", "approver"];
  const active = roles.map((role, index) => ({
    id: `member-${index + 1}`,
    org_id: "org-1",
    user_id: `user-${index + 1}`,
    role,
    department: index === 0 ? "Finance" : "Accounts Payable",
    spending_limit: role === "approver" ? 100000 : 10000,
    payment_approval_limit: role === "approver" ? 100000 : null,
    invitation_status: "active",
    is_active: true,
    created_at: "2025-11-02T09:00:00Z",
    updated_at: "2025-12-01T09:00:00Z",
  }));
  return [
    ...active,
    {
      id: "member-9",
      org_id: "org-1",
      user_id: "user-9",
      role: "ap_member",
      department: "Accounts Payable",
      spending_limit: null,
      payment_approval_limit: null,
      invite_email: "new.starter@acme.example",
      invitation_status: "pending",
      is_active: false,
      created_at: "2025-12-10T09:00:00Z",
      updated_at: "2025-12-10T09:00:00Z",
    },
  ];
}

/** Three pooled approval groups, so the frame's three cards are all populated. */
export function approvalGroups() {
  return [
    { id: "grp-ap", org_id: "org-1", name: "AP Specialists", description: "Invoice coding, 3-way PO matching, and initial exception triage.", created_at: "2025-11-02T09:00:00Z", updated_at: "2025-11-02T09:00:00Z" },
    { id: "grp-fc", org_id: "org-1", name: "Finance Controllers", description: "GL account verification, variance sign-off, and payment batch release.", created_at: "2025-11-12T09:00:00Z", updated_at: "2025-11-12T09:00:00Z" },
    { id: "grp-exec", org_id: "org-1", name: "Executive Approvers", description: "High-value capital expenditure and non-PO contract authorizations.", created_at: "2025-11-21T09:00:00Z", updated_at: "2025-11-21T09:00:00Z" },
  ];
}

const groupSizes = { "grp-ap": 3, "grp-fc": 3, "grp-exec": 2 };

export function groupMembers(groupId) {
  const size = groupSizes[groupId] ?? 1;
  return Array.from({ length: size }, (_, index) => ({
    id: `${groupId}-member-${index + 1}`,
    group_id: groupId,
    user_id: `user-${index + 1}`,
    created_at: "2025-11-02T09:00:00Z",
  }));
}

/** Two active routing rules, so the approval-hierarchy tile reports live activity. */
export function approvalRules(scope) {
  const base = {
    description: null,
    is_active: true,
    vendor_id: null,
    department: null,
    cost_center: null,
    location: null,
    document_type: null,
    risk_level: null,
    requires_po: null,
    step_number: 1,
    execution_mode: "sequential",
    approver_type: "role",
    approver_id: null,
    approver_group_id: null,
    conditions: null,
    actions: null,
  };
  if (scope === "payment") {
    return [
      { ...base, id: "rule-pay-1", name: "Payment release over threshold", priority: 10, scope: "payment", min_amount: 25000, max_amount: null, step_name: "Payment release", approver_role: "owner" },
    ];
  }
  return [
    { ...base, id: "rule-bill-1", name: "High-value IT purchases", priority: 10, scope: "bill", min_amount: 10000, max_amount: null, step_name: "Finance review", approver_role: "approver" },
    { ...base, id: "rule-bill-2", name: "Pooled AP processing", priority: 50, scope: "bill", min_amount: null, max_amount: 10000, step_name: "AP pool", execution_mode: "group", approver_type: "group", approver_role: null, approver_group_id: "grp-ap" },
  ];
}
