# FreePi 3 → backend owner: minimal contract requests (Batch V3-2)

From: FreePi 3 (Particle 1), branch `feat/v3-frontend-particle1` @ `cb2d9d5`.
No backend file was modified. Each item is a real gap the frontend cannot close.

1. `POST /members/accept-invite` → add `org_id` (and `role`) to the answer
   `{ membership_id, status }`. Today the invited workspace is inferred as the
   single company that appeared across the attempt; `org_id` makes it exact.
2. Bind the invitation to the principal: `accept_org_member_invitation`
   activates the row for whoever presents the token (it never compares
   `user.email` with the row's `invite_email`). Suggested: 403
   `INVITATION_NOT_FOR_THIS_USER` when they differ.
3. Optional `GET /members/invitation?token=…` for an authenticated principal
   returning `{ org_name, role, expires_at, status }`. Until then ONB-JOIN shows
   a deliberately limited-information state.
4. Recovery-code acknowledgement at enrolment, so ONB-06 can leave "Unconfirmed".
5. Consent persistence (policy + version + accepted_at) for AUTH-01.
6. Optional ONB-01…05 questionnaire fields (role preference, company count,
   trading name, revenue band, purchase-order habit, provider company,
   per-invite role). None of these may grant a permission.
