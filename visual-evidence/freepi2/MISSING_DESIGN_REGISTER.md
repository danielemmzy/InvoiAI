# FreePi 2 — missing-design and dependency register

Kept separate from implementation defects so a missing approved design never blocks available work
and an unimplemented design is never invented. Owner: FreePi 2.

## 1. Missing approved customer designs (block measuring, not functionality)

| # | Surface | Route | What is missing | Impact | Status |
| --- | --- | --- | --- | --- | --- |
| MD-01 | Document Intelligence correction — mobile | `/dashboard/document/[id]` at 390px | No approved 390px Stitch reference for the `03` correction states | Mobile correction states are verified functionally (Playwright 390px usability), not by Stitch diff | Open — blocked on design delivery |
| MD-02 | Supplier profile — alternate generations | `/dashboard/vendors/[vendorId]` | Alternates `960a3426`, `1ae09f97`, `41f854d7`, `3fb3bbd3`, `059df93a`, `a6f9ba40`, `1d75452a`, `181e456d`, `52722220`, `4f10193f`, `304f0f28`, `99d67f1e`, `f7772507`, `97792e17`, `d006ead3`, `12b78b38`, `0573a670`, `f7fb65b3`, `c895c1b0`, `866f240d` | Canonical first generation is implemented and measured; alternates are distinct same-title generations | Open — needs product decision on which generation is authoritative |
| MD-03 | Purchase order hub structure conflict | `/dashboard/purchase-orders` | `250d52fd` (3-card KPI strip + table/inspector) vs `94ceef3a` (4 KPI cards + tab bar + Procurement Register) | Route implements canonical `250d52fd`; both are captured, no rebuild attempted | Open — architectural disposition required |
| MD-04 | Public landing / pricing | `/`, pricing surface | `B6-PUB-01` / `B6-PUB-02` have no approved successor design | Not FreePi 2 scope; no design, no pricing claims | Open — Product Owner dependency (FreePi 1 domain) |
| MD-05 | **Batch 1 pixel authority** — Purchase Order Detail / Receipt Evidence / Record Goods Receipt / No Receipts Recorded | `/dashboard/purchase-orders/[id]` and its `?evidence=`/`?state=` states, desktop and mobile | The brief's authority (`InvoiAI - Consistent Customer Desktop.pdf` p.36/38/39/42, `InvoiAI - Desktop Navigation Side by Side.pdf`, `InvoiAI - Missing Screen Coverage.pdf`, owner-approved native PNGs) is not retrievable: the ChatGPT space page returns an unauthenticated client shell and no PDF/PNG exists on the machine. Only the superseded `s06-*` Stitch exports are present, and the brief forbids using them as the pixel target. | All four surfaces are implemented and captured at 1440×900 and 390×844; **no pixel PASS is claimed**. Exact unblocking inputs listed in `batch1/REFERENCE_MANIFEST.md` §1 (eight items). | **BLOCKED — PIXEL REFERENCE AUTHORITY** — needs the PDF revision and the owner-approved native PNG exports, plus a decision on which historical Stitch frames remain applicable |
| MD-06 | Purchase Order Detail — expected delivery | `/dashboard/purchase-orders/[id]` | The purchase-order contract has no expected-delivery field; the UI currently shows `expiry_date` under an "Expected Delivery" label | Label shows the only date the contract returns; no value is invented | Open — needs a contract decision (backend or relabel) |
| MD-07 | Supplier credit creation — mobile | `/dashboard/vendors/[vendorId]` at 390px | The narrow supplier-profile composition has **no** credit-creation action: measured 0 buttons matching `Record supplier credit` at 390×844, while the desktop composition has two (Supplier actions card and the Supplier Credits header). Creating a credit from a phone is therefore unsupported, not merely uncaptured. | The desktop dialog is implemented and captured (`batch2/after-canonical-shell/dialogs/desktop/credit-create-dialog.png`). The narrow frame is recorded as `not_in_composition` in `manifest-dialogs.json` rather than faked. No control was added, because that would invent an unapproved mobile design. | Open — needs an approved narrow composition for the supplier credit action (or a product decision that mobile credit creation is out of scope) |

## 2. Backend contract dependencies (no endpoint, so honestly absent)

| # | Need | Current honest behaviour |
| --- | --- | --- |
| DEP-01 | Organisation-wide paginated goods-receipt listing | GRN register aggregates `GET /ap/matching/receipts/{po}` for the 10 most recent POs and states the scope in the header chip and footnote |
| DEP-02 | Purchase-order aggregate/total endpoint | Hub loads every page (bounded 10×200) and labels partial loads; no aggregate endpoint exists |
| DEP-03 | PO reporting-currency conversion | Aggregates are summed per transaction currency and other currencies are disclosed, never converted client-side |
| DEP-04 | Worker congestion / pause / DLQ operator controls | Batch diagnostics show real document-level status; worker control surfaces are described as unavailable, not simulated |
| DEP-05 | Per-field OCR confidence | Document-level confidence only; field-level chips not invented |
| DEP-06 | Signed source preview + packed-slip attachments | Preview labelled illustrative/unavailable |
| DEP-07 | Receipt discrepancy flag / Save-as-Draft | Control disabled/omitted with an honest note |
| DEP-08 | Goods-receipt write path uses `record_goods_receipt` | `POST /goods-receipts` (`backend/app/routers/goods_receipts.py`) is a plain insert that bypasses the atomic RPC, so server-side idempotency, status validation, PO-line ownership and PO-receivable checks are skipped. Batch 1 keeps client-side idempotency (one `external_id` per attempt) and reports an unanswered write as unresolved; it does not change the backend. | Open — backend lane |
| DEP-09 | Authoritative reconciliation read for one receipt attempt | No `GET /goods-receipts/{external_id}` exists, so an uncertain outcome is reconciled against `GET /ap/matching/receipts/{po}` by attempt reference. If two attempts shared a reference the match would be ambiguous, which is why the reference is now collision-free. | Open — backend lane |

## 3. Admin Console and PostHog design dependencies (out of FreePi 2 scope)

- Campaign IV Admin Console screens: owned by the Admin Console track; no customer-frontend dependency.
- PostHog dashboards/annotations: no design supplied; customer-facing analytics availability is unchanged and verified by `product-analytics-availability.test.mjs`.

## 4. Implementation defects (tracked separately)

Tracked in `COMPLETION_REGISTER.md` §"Correction round outcomes", §"Batch S", §"Batch T" and
§"Batch U". No open implementation defect remains in FreePi 2 owned scope as of `2311ab8`.

Batch 1 (`a4b1520`) fixed ten defects in the owned PO/receipt surfaces — see
`batch1/BATCH1_EVIDENCE.md` §12. Three defects are open by choice and tracked above (DEP-08,
MD-06) or in the backend lane.

## 5. Missing mandatory verification

| # | Verification | Why missing | Compensating evidence |
| --- | --- | --- | --- |
| MV-01 | Authenticated staging E2E against live Campaign III APIs | Staging dependency; no authorized live run this session | Fixture-backed visual + functional + Playwright lanes (labelled fixture-backed everywhere) |
| MV-03 | Exact frame-to-frame pixel comparison for the Batch 1 PO/receipt surfaces | MD-05: no approved native frame exists in this environment | Eight original-resolution captures of the built application at 1440×900 and 390×844 with a machine-readable receipt (`batch1/captures/`, `batch1/reference-manifest.json`). Layout and state are verified functionally and visually, not against an approved reference. |
| MV-02 | Stitch diff for mobile correction states | No approved reference (MD-01) | `tests/e2e/mobile-shell.spec.ts` renders all 36 owned routes at 390×844 (canonical mobile chrome, no horizontal overflow, scroll reachable, drawer `aria-modal`/Escape) and the route gallery holds the mobile render of every route under `batch-u/after-full/mobile/`. Layout is verified functionally and visually, not against an approved 390px reference. |
