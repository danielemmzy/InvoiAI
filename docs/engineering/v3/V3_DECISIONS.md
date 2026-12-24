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
