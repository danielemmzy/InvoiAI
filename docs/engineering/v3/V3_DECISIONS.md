# V3 decisions register — FreePi 1

Each entry records a decision taken inside already-approved scope. No approved
design was redesigned.

## D-V3-01 — Overview cards are built by a pure model

`src/lib/v3Overview.ts` owns the six cards, their order, their states and their
routes; `app/dashboard/page.tsx` renders what it returns. This makes the
"missing is not zero" and "currencies are not combined" rules unit-verifiable
instead of being spread through JSX.

## D-V3-02 — The receipts-required card is present and unavailable

No contract reports a receipts-required count. The card renders the gap in words
with no route and no zero. Inventing a link or a figure was rejected.

## D-V3-03 — Approval is not settlement

`paymentStage` puts an instruction fact above the approval flag and treats the
contract's `paid` instruction status as `unknown`, because no provider rail is
enabled in this release. Only a provider confirmation could produce
`confirmed_paid`.

## D-V3-04 — The published reconciliation read contract is consumed for the summary only

FreePi 2 owns the reconciliation detail screens. FreePi 1 consumes
`GET /ap/reconciliation/overview` for the Overview summary and the entry link,
and preserves the contract's non-additive, read-only semantics.

## D-V3-05 — A save is confirmed from the stored record

A 2xx on a PATCH is not treated as proof of what is stored. The settings form
refetches and compares; a mismatch or an unreadable record reports "not
confirmed" instead of "saved".

## D-V3-06 — Invitation delivery is stated as not reported

The members contract carries `invitation_status` but not delivery. The screen
states that the invitation was created, that the person is not a member until
they accept, and that delivery is not reported.

## D-V3-07 — Integration states the contract cannot support are not offered

Expired, pending and failed are not derivable from the connections contract, so
they are not drawn. Only connected, disconnected and not connected appear.

## D-V3-08 — The HOME-01 range and currency filters now scope the summary

The filter controls existed but their values never reached the summary request.
They now resolve to `date_from`/`date_to`/`currency` against today's date.

## D-V3-09 — The submission gate sits at the mutation boundary, not on the button

`src/lib/paymentSubmit.ts` owns in-flight blocking, ambiguity and workspace
fencing. A 2xx is the only thing that reports success; a network error, timeout or
5xx leaves the document in `unresolved` and blocks any further submission —
including one with a different state or value date, which would produce a
different idempotency key and therefore a second instruction. Only an
authoritative readback of the instruction list clears the uncertainty. A 4xx is a
definite refusal and is safe to retry.

## D-V3-10 — A provider with no connection row is "Not connected", not absent

Integrations renders one card per known provider from `readConnections()`, so a
missing row is an explicit state rather than a missing card. States the contract
cannot report (expired, pending, failed) are named in words; no pill is drawn.

## D-V3-11 — A screen test asserts the call, not the import

`src/lib/screenIntegration.test.ts` reads the screen source and requires the
helper symbol to be invoked. An import, or a helper's own unit suite, is not
evidence that the screen is implemented.

## D-V3-12 — The private authority pack is never tracked

Extracts live only under `/home/developer/invoiai-v3-handoff/`. `.gitignore`
carries a narrow `.v3-authority/` rule. Board identifiers may be cited in the
registers; board contents may not.

## D-V3-13 — Attempts are durable, scoped and written before dispatch

A payment attempt lives in a validated browser store keyed by principal,
workspace, document and operation, plus the exact instruction id for a
cancellation. It is written before the request leaves, so reload, navigation and
a workspace switch cannot lose it, and several ambiguous bills are kept apart.

## D-V3-14 — Only 400, 403, 404 and 422 permit a correction

Every other answer — 401, 408, 409, 425, 429, any 5xx, and no answer at all —
retains the uncertainty. A rate limit or a session expiry does not prove that
nothing happened.

## D-V3-15 — Absence in a readback is never proof

Only the exact idempotency key in a fresh, complete instruction list (or the
exact instruction showing `cancelled`) resolves an attempt. A stale, partial or
failing readback, and an empty list, all keep the attempt unresolved and the
screen offers read-only recovery instead of a retry.

## D-V3-16 — Unreadable or unwritable storage fails closed

If the attempt store cannot be read or written, nothing is dispatched. A browser
that cannot keep the record cannot be trusted to submit a financial instruction.

## D-V3-17 — The auth split widens above 1280px

The 8/4 split left the form column ~329px of content and broke the approved
headings mid-phrase. Above 1280 the split is 7/5 so sign in, sign up and
onboarding keep the approved heading on its intended lines. Countersigned for
FreePi 3, who owns those page files.

## D-V3-18 — Company switching stays a FreePi 1 lane

FreePi 3 asked for a countersign to move the switcher. Countersigned: FreePi 1
keeps `/workspace` and `components/stitch/workspace/**`; FreePi 3's onboarding
continues to hand off to `/dashboard`.

## Closure decisions (25 Dec 2026)

- The similarity figures are **not** presented as individual visual acceptance.
- The `/integrations` rail destination is gone; the route stays live and owns no
  nav item (asserted as its own shell case).
- The mobile bottom navigation marks an item current only when that item owns the
  route it is on.
- Financial amounts are never enabled by an environment variable alone: the
  attested backend commit must match an approved allowlist entry.
