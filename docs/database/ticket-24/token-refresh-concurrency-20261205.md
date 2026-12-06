# INV-F37 — expired OAuth tokens were never refreshed; refreshes could clobber each other

Date: 2026-12-05 (audit session 3)
Status: **CONFIRMED and CORRECTED**, locally verified; hosted provider verification
outstanding.

## The defect

`TokenService.get_access_token` returned the stored access token unconditionally.
Nothing in the request path compared `integration_connections.expires_at` with the
current time; the only refresh was the hourly `TokenRefreshWorker` sweep, which
also skips connections whose `expires_at` is NULL.

Consequences:

1. A request made after expiry reached the provider with a stale bearer token,
   returned 401, and `BaseAPIClient` raised `TokenExpiredError`.
   `BillSyncWorker._is_transient` classifies `TokenExpiredError` as **not**
   transient, so the durable sync intent was settled `failed` / `retryable=false`
   (`CODE_REJECTED`). A synchronization that one refresh would have completed was
   permanently rejected.
2. Providers rotate the refresh token on every use. Two refreshers (hourly sweep
   and a second API process, or two sweep replicas) could both read refresh token
   R1, both exchange it, and both write; the loser overwrote the winner's valid
   rotated token with a credential the provider had just invalidated, breaking the
   connection until re-consent.

## Reproduction

`tests/test_token_service_concurrent_refresh.py` — with the old code,
`test_expired_access_token_is_refreshed_before_use` (no refresh call),
`test_losing_a_concurrent_refresh_adopts_the_winner_credential` (no CAS) and
`test_refresh_window_covers_tokens_about_to_expire` (no proactive path) fail.

## Correction

- `TokenService.get_access_token` accepts the provider OAuth client and refreshes
  when `expires_at` is inside a 120-second skew window. Callers that cannot refresh
  keep the previous behaviour (explicitly tested).
- The write is a compare-and-swap on the refresh token that was actually used
  (`IntegrationConnectionRepository.update_tokens_if_current`). A racer that loses
  re-reads the connection and uses the winner's token instead of overwriting it.
- `TokenService.refresh_connection` (the hourly sweep) uses the same CAS, so the
  sweep and the request path cannot corrupt each other.
- `XeroClient` and `QuickBooksClient` pass their OAuth client into the token
  service.

## Verification

6 tests in `tests/test_token_service_concurrent_refresh.py`; mutation M16 (remove
the proactive branch) fails 3 of them. Existing token-service and token-worker
suites pass unchanged.

## Residual risk

- Connections with `expires_at` NULL are not proactively refreshed. That is the
  historical state for rows created without an expiry; a 401 on those still ends
  as a deterministic sync failure. A backfill or a "refresh on 401 once" path is
  not implemented (a 401 after dispatch must not be blindly retried).
- Clock skew beyond the 120-second window can still let a request outlive its
  token; the resulting 401 is the documented deterministic failure.
- There is no distributed lock; the CAS makes the *stored credential* correct, but
  a losing refresher may still spend one failed provider call.
