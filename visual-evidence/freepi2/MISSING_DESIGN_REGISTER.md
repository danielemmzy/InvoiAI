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

## 3. Admin Console and PostHog design dependencies (out of FreePi 2 scope)

- Campaign IV Admin Console screens: owned by the Admin Console track; no customer-frontend dependency.
- PostHog dashboards/annotations: no design supplied; customer-facing analytics availability is unchanged and verified by `product-analytics-availability.test.mjs`.

## 4. Implementation defects (tracked separately)

Tracked in `COMPLETION_REGISTER.md` §"Correction round outcomes", §"Batch S", §"Batch T" and
§"Batch U". No open implementation defect remains in FreePi 2 owned scope as of `2311ab8`.

## 5. Missing mandatory verification

| # | Verification | Why missing | Compensating evidence |
| --- | --- | --- | --- |
| MV-01 | Authenticated staging E2E against live Campaign III APIs | Staging dependency; no authorized live run this session | Fixture-backed visual + functional + Playwright lanes (labelled fixture-backed everywhere) |
| MV-02 | Stitch diff for mobile correction states | No approved reference (MD-01) | `tests/e2e/mobile-shell.spec.ts` renders all 36 owned routes at 390×844 (canonical mobile chrome, no horizontal overflow, scroll reachable, drawer `aria-modal`/Escape) and the route gallery holds the mobile render of every route under `batch-u/after-full/mobile/`. Layout is verified functionally and visually, not against an approved 390px reference. |
