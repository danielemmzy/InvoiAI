# Ticket 4 — legacy privileged-helper grant hardening (2026-12-03)

**Local + read-only catalog evidence. No hosted write or deployment.**

## Finding

A read-only catalog query on staging (`woobcttpojvnegwnheds`) for every
`public` SECURITY DEFINER function executable by `anon` or `authenticated`
returned exactly six functions:

| Function | Returns | Pinned search_path | anon | authenticated |
|---|---|---|---|---|
| `get_org_context(uuid, uuid)` | jsonb | none | yes | yes |
| `handle_new_user()` | trigger | none | yes | yes |
| `claim_notification_deliveries(integer)` | setof | `public` | yes | yes |
| `recover_stale_notification_deliveries(integer, integer)` | integer | `public` | yes | yes |
| `is_active_org_member(uuid)` | boolean | `pg_catalog, public, auth` | yes | yes |
| `is_org_admin(uuid)` | boolean | `pg_catalog, public, auth` | yes | yes |

These are legacy baseline functions, not part of the `20261202`/`20261203`
delta. The `20261202_ticket4_z_caller_permissions.sql` migration globally
revokes public-schema function execution and re-grants a reviewed allow-list,
but that migration is **not deployed** (see
`ac8-deployment-delta-20261203.md`). Until it is, the anonymous and
authenticated API roles can execute the helpers above.

## Why it matters

- `get_org_context(p_user_id, p_org_id)` is SECURITY DEFINER and accepts a
  caller-chosen user id and organisation id. It returns organisation settings,
  the member row (role, spending limit, active flag) and usage. Executable by
  `anon`/`authenticated`, it is a tenant/user enumeration primitive that bypasses
  RLS. The backend only calls it with a verified caller context, so it should be
  service-only.
- `handle_new_user()` is an `auth.users` trigger body. Directly executable by
  API roles, it would let a caller cause profile/workspace rows to be created
  outside the auth trigger. It is not an RPC.
- `claim_notification_deliveries` and `recover_stale_notification_deliveries` are
  worker queue helpers. Executable by clients, they expose queue mutation.
- `is_active_org_member` / `is_org_admin` must remain executable by
  `authenticated` because RLS policies call them; `anon` has no legitimate use.

## Fix (forward-only, additive)

`backend/migrations/20261203_ticket4_legacy_function_grants.sql`:

- Pins `search_path` on all six functions (the two membership helpers already had
  it; `get_org_context`, `handle_new_user` and both notification helpers did
  not).
- Revokes execute from `public, anon, authenticated` for the four backend-only
  helpers and grants `service_role`.
- Revokes execute from `public, anon` for the two membership helpers and grants
  `authenticated, service_role`.
- Wraps each change in `to_regprocedure` guards so the file is idempotent and
  safe on a database that has not yet run the baseline.

It is independent of `20261202_z_caller_permissions.sql`, so it closes the
legacy grants even if the broader caller-permission migration is delayed. It
does not rewrite applied migration history and does not touch data.

## Verification

`backend/tests/test_ticket4_legacy_function_grants.py` creates the six
functions with permissive grants in discretion-free disposable PostgreSQL, then
applies the migration twice and asserts:

- backend-only helpers: `anon`/`authenticated` denied, `service_role` allowed;
- membership helpers: `anon` denied, `authenticated`/`service_role` allowed;
- every function has a pinned `search_path`;
- re-apply is idempotent.

Result: **8 passed** in 2.88s.

## Residual

- The migration is **undeployed**. Staging still shows all six executable by the
  API roles until an approved apply.
- The `20261202` caller-permission migration remains the broader control; this
  file is defence in depth, not a replacement.
- No other SECURITY DEFINER function on staging is executable by `anon` or
  `authenticated`, so this closes the complete observed legacy surface.
