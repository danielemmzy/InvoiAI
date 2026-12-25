import { client } from "@/api/client";

export interface OrgMember {
  id: string;
  org_id: string;
  user_id: string;
  role: string;
  access_role_id?: string | null;
  department?: string | null;
  cost_center?: string | null;
  spending_limit?: number | null;
  payment_approval_limit?: number | null;
  supervisor_id?: string | null;
  invite_email?: string | null;
  invitation_status?: "active" | "pending" | "expired" | "cancelled";
  is_active: boolean;
  joined_at?: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * `POST /members/accept-invite` — `invitation-onboarding-authority-v1.md`.
 *
 * `org_id` is the organization the database activated, so the workspace is never
 * inferred from a workspace-list difference. `user_id` is the authenticated
 * principal the membership was created for. No token, email or other secret is
 * returned. Additive change: `membership_id` and `status` are unchanged.
 */
export interface AcceptInviteResponse {
  membership_id: string;
  org_id: string;
  user_id: string;
  role: string;
  status: string;
}

export interface InviteMemberInput {
  email: string;
  role: "admin" | "ap_member" | "approver";
  department?: string;
  spending_limit?: number;
}

export interface SeatSummary {
  included: number | null;
  used: number;
  pending: number;
  available: number | null;
  unlimited: boolean;
  additional_seat_rate: null;
}

export interface ApprovalLimitsInput {
  spending_limit?: number | null;
  payment_approval_limit?: number | null;
  supervisor_id?: string | null;
}

export const membersApi = {
  list: async () => (await client.get<OrgMember[]>("/members")).data,
  seats: async () => (await client.get<SeatSummary>("/billing/seats")).data,
  changeRole: async (membershipId: string, role: string) =>
    (await client.patch<OrgMember>(`/members/${membershipId}/role`, { role })).data,
  changeAccessRole: async (membershipId: string, roleId: string) =>
    (await client.patch<OrgMember>(`/members/${membershipId}/access-role/${roleId}`)).data,
  invite: async (payload: InviteMemberInput) =>
    (await client.post<{ membership_id: string; invite_email: string; status: string }>("/members/invite", payload)).data,
  setApprovalLimits: async (membershipId: string, payload: ApprovalLimitsInput) =>
    (await client.patch<OrgMember>(`/members/${membershipId}/approval-limits`, payload)).data,
  remove: async (membershipId: string) =>
    (await client.delete<{ status: string }>(`/members/${membershipId}`)).data,
  resend: async (membershipId: string) =>
    (await client.post(`/members/${membershipId}/resend`)).data,
  cancelInvitation: async (membershipId: string) =>
    (await client.post(`/members/${membershipId}/cancel-invitation`)).data,
  /**
   * Accept an invitation. The backend owns the decision: it validates the
   * token, the expiry, the seat limit and the membership row. The answer names
   * the membership only — the workspace it belongs to is established from the
   * account's own workspace list, never from the invitation text.
   */
  acceptInvite: async (token: string) =>
    (await client.post<AcceptInviteResponse>("/members/accept-invite", { token })).data,
};
