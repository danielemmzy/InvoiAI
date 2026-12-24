# V3 decisions — FreePi 2

1. **Fail closed on unreadable attempt state.** Malformed, truncated or
   unreadable attempt storage blocks purchase-order creation; it is never read
   as "no unresolved submission".
2. **Exact money comparison.** Decimal strings normalised, no `Number()`
   coercion, no rounding. Missing amount or currency is not a match.
3. **Workspace epoch.** The store counts workspace switches (including A→B→A);
   asynchronous completions re-check identity and epoch at every boundary.
4. **Unresolved attempts survive workspace switches.** A switch no longer clears
   an attempt that nothing verified.
5. **Exact single register match only.** Ambiguity is never resolved; the first
   matching row is never accepted.
6. **Persist before dispatch for AP admission.** Selection attempt written before
   the POST; a failed request does not clear it. Only an authoritative readback
   confirms.
7. **Withhold scoped monetary totals.** While the backend computes some totals
   at organization scope, supplier/PO-scoped summaries show no monetary amount.
   No frontend aggregation substitutes, and no zero is displayed.
8. **Preview reconciliation contract superseded.** Screens read the canonical
   contract only; the preview module stays for its existing tests.
