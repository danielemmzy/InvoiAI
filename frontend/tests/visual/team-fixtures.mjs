/**
 * Team, Access & Approval Groups visual fixtures.
 *
 * Shapes mirror the real contracts exactly —
 *   GET /members                              -> OrgMember[]
 *   GET /billing/seats                        -> SeatSummary
 *   GET /organization-access/roles            -> OrganizationRoleProfile[]
 *   GET /organization-access/authorities      -> ApprovalAuthority[]
 *   GET /organization-access/delegations      -> ApprovalDelegation[]
 *   GET /organization-access/sod-rules        -> SodRule[]
 * — and exist only so a screenshot is reproducible. Amounts are LOCAL FIXTURE
 * VALUES for layout comparison, not approved commercial terms.
 */

const now = Date.parse("2026-05-20T09:00:00Z");
const iso = (days) => new Date(now + days * 86_400_000).toISOString();

export const members = [
  {
    id: "mem-1", org_id: "org-visual", user_id: "user-1", role: "owner",
    access_role_id: "role-3", department: "Finance", cost_center: "CC-100",
    spending_limit: 0, payment_approval_limit: 0, supervisor_id: null,
    invite_email: "sarah.jenkins@acmeglobal.example", invitation_status: "active",
    is_active: true, joined_at: "2025-11-02T09:00:00Z",
    created_at: "2025-11-02T09:00:00Z", updated_at: "2026-05-01T09:00:00Z",
  },
  {
    id: "mem-2", org_id: "org-visual", user_id: "user-2", role: "approver",
    access_role_id: "role-2", department: "Finance — Controlling", cost_center: "CC-200",
    spending_limit: 250000, payment_approval_limit: 100000, supervisor_id: "mem-1",
    invite_email: "marcus.vance@acmeglobal.example", invitation_status: "active",
    is_active: true, joined_at: "2025-12-11T09:00:00Z",
    created_at: "2025-12-11T09:00:00Z", updated_at: "2026-04-22T09:00:00Z",
  },
  {
    id: "mem-3", org_id: "org-visual", user_id: "user-3", role: "ap_member",
    access_role_id: "role-1", department: "Accounts Payable", cost_center: "CC-210",
    spending_limit: 50000, payment_approval_limit: null, supervisor_id: "mem-2",
    invite_email: "elena.rostova@acmeglobal.example", invitation_status: "active",
    is_active: true, joined_at: "2026-01-08T09:00:00Z",
    created_at: "2026-01-08T09:00:00Z", updated_at: "2026-03-30T09:00:00Z",
  },
  {
    id: "mem-4", org_id: "org-visual", user_id: "user-4", role: "admin",
    access_role_id: null, department: "Operations", cost_center: null,
    spending_limit: null, payment_approval_limit: null, supervisor_id: null,
    invite_email: "sophia.almansoor@acmeglobal.example", invitation_status: "active",
    is_active: true, joined_at: "2026-02-14T09:00:00Z",
    created_at: "2026-02-14T09:00:00Z", updated_at: "2026-02-14T09:00:00Z",
  },
  {
    id: "mem-5", org_id: "org-visual", user_id: "user-5", role: "ap_member",
    access_role_id: "role-1", department: "Accounts Payable", cost_center: null,
    spending_limit: null, payment_approval_limit: null, supervisor_id: null,
    invite_email: "david.chen@acmeglobal.example", invitation_status: "pending",
    is_active: false, joined_at: null,
    created_at: "2026-05-18T09:00:00Z", updated_at: "2026-05-18T09:00:00Z",
  },
  {
    id: "mem-6", org_id: "org-visual", user_id: "user-6", role: "approver",
    access_role_id: "role-2", department: "Treasury", cost_center: null,
    spending_limit: null, payment_approval_limit: null, supervisor_id: null,
    invite_email: "priya.raman@acmeglobal.example", invitation_status: "expired",
    is_active: false, joined_at: null,
    created_at: "2026-05-02T09:00:00Z", updated_at: "2026-05-16T09:00:00Z",
  },
];

export const seats = {
  included: 25,
  used: 4,
  pending: 1,
  available: 21,
  unlimited: false,
  additional_seat_rate: null,
};

export const roles = [
  {
    id: "role-1", role_key: "ap_member", name: "Invoice Reviewer",
    description: "Upload, code and review invoices; cannot approve.",
    permissions: ["VIEW_DOCUMENTS", "UPLOAD_DOCUMENTS", "EDIT_DOCUMENTS", "VIEW_FINANCE"],
    is_system: true, is_active: true,
  },
  {
    id: "role-2", role_key: "approver", name: "Approver",
    description: "Approve or reject within the assigned signing authority.",
    permissions: ["VIEW_FINANCE", "VIEW_APPROVALS", "APPROVE_DOCUMENTS"],
    is_system: true, is_active: true,
  },
  {
    id: "role-3", role_key: "owner", name: "Workspace Owner",
    description: "Full tenant configuration and billing authority.",
    permissions: ["MANAGE_FINANCE", "APPROVE_DOCUMENTS", "MANAGE_BILLING", "UPDATE_SETTINGS"],
    is_system: true, is_active: true,
  },
];

export const authorities = [
  {
    id: "auth-1", membership_id: "mem-2", approval_type: "invoice", currency: "GBP",
    limit_amount: 250000, can_self_approve: false, can_approve_exceptions: true,
    effective_from: "2026-01-01", effective_until: null, is_active: true,
  },
  {
    id: "auth-2", membership_id: "mem-2", approval_type: "payment", currency: "GBP",
    limit_amount: 100000, can_self_approve: false, can_approve_exceptions: false,
    effective_from: "2026-01-01", effective_until: null, is_active: true,
  },
  {
    id: "auth-3", membership_id: "mem-3", approval_type: "invoice", currency: "GBP",
    limit_amount: 50000, can_self_approve: false, can_approve_exceptions: false,
    effective_from: "2026-02-01", effective_until: null, is_active: true,
  },
  {
    id: "auth-4", membership_id: "mem-1", approval_type: "invoice", currency: "GBP",
    limit_amount: 0, can_self_approve: false, can_approve_exceptions: true,
    effective_from: "2025-11-02", effective_until: null, is_active: true,
  },
];

export const delegations = [
  {
    id: "del-1", delegator_membership_id: "mem-2", delegatee_membership_id: "mem-3",
    scope: {}, starts_at: iso(-3), ends_at: iso(6),
    reason: "Annual leave",
  },
  {
    id: "del-2", delegator_membership_id: "mem-4", delegatee_membership_id: "mem-2",
    scope: {}, starts_at: iso(-30), ends_at: iso(-2),
    reason: null,
  },
];

export const sodRules = [
  { id: "sod-1", rule_key: "no_self_approval", enabled: true, description: "A requester cannot approve their own invoice." },
  { id: "sod-2", rule_key: "no_self_pay", enabled: true, description: "A payment authoriser cannot release their own instruction." },
];
