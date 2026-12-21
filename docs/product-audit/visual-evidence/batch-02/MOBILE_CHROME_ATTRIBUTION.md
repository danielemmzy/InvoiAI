# Work Queue mobile frames — attribution and measured deviations

Frames captured from the approved Stitch project `2880789520122948086`:

| Frame | Screen id | Route | 2× image | identical % | mean Δ |
|---|---|---|---|---|---|
| `wq-invoices-mobile` | `b82bcae928a84c7e95db4df053abbcce` | `/dashboard/work-queue?view=invoices` | 780×2082 | 83.89 | 7.79 |
| `wq-exceptions-mobile` | `93300ed6faea440c8a13e3ca15b12d3b` | `/dashboard/work-queue?view=exceptions` | 780×1872 | 61.03 | 16.25 |
| `wq-approvals-mobile` | `57fdf63ed09f48478aa477a3abce2519` | `/dashboard/work-queue?view=approvals` | 780×2316 | 66.10 | 14.92 |

Every frame is a 390px CSS viewport at device scale factor 2, captured against the running
application (`next start`, commit recorded below) with deterministic `/api/bff/**` fixtures, and
compared at native dimensions with no resize. Per-frame receipts:
`docs/product-audit/visual-evidence/batch-02/<slug>/verification.json`.

## Corrections applied from these frames

| Element | Reference | Application before | Application now |
|---|---|---|---|
| Mobile bottom-nav label | `Work Queue` (`b82bcae9…`) | `Queue` | `Work Queue` |
| Invoice card footer rule | `mt-3 pt-2.5` (12px / 10px) | 12px / 12px | 12px / 10px |
| Mobile header ERP pill | `ERP Synced` | `quickbooks synced` | `ERP Synced` |
| Approval card radius | `rounded-2xl` (16px) | 12px | 16px |
| Approval card footer | `pt-1`, no rule, badge left + actions right | 12px top rule, no action group | matched |
| Approval step name | body-md 14/20 400 | 14/20 600 | 14/20 400 |
| Approval vendor title | title-md 16/24 600 | 14/20 600 | 16/24 600 |
| Exception code / meta | label-md 13/16 500 · `mb-1.5` (6px) | 11/14 600 · 4px | matched |

The three invoice fixes took that frame from 74.18 % identical (mean Δ 10.61) to 83.89 %
(mean Δ 7.79).

## Category F — conflicting reference generations in the shared mobile chrome

The five approved mobile frames do not agree with each other on the chrome they share:

| Frame | Header | Heading | Bottom nav |
|---|---|---|---|
| invoices `b82bcae9…` | 60px bar, workspace pill, ERP pill | 24/32 600 (`headline-md`) | 5 items: Work Queue · Invoices · Exceptions · Approvals · Settings |
| exceptions `93300ed6…` | 56px bar (`h-14`), `Sample data` pill | 26/34 600 (`headline-lg-mobile`) | 5 items, active pill `#DDE1FF`, 74px tall |
| approvals `57fdf63e…` | 56px bar, 4-item nav | 26/34 600 | 4 items: Queue · Capture · Approvals · Settings (58px, `p-1 8px`) |
| reports aging/insights mobile (`8656b08…`, `3c07448…`) | as invoices | 26/34 600 | 5 items as invoices |

Decision (recorded, not silent): the shared mobile chrome keeps the 5-destination navigation and
the 60px header, which four of the five approved frames agree on and which every other mobile
route in the application uses. The 4-item navigation drawn only in the approvals frame is not
implemented because it would remove Invoices and Exceptions from the bottom bar everywhere.

Open, tracked as **B5-MOB-01** in `MISSING_DESIGN_REGISTER.md`: the mobile page heading scale
(24px in the invoices frame, 26px in the other four) and the `Sample data` header pill in the
exceptions frame. The pill is not rendered: the application is showing live API data, and
labelling live data "Sample data" would misstate the source. Awaiting one Product Owner decision
on the canonical mobile heading token and whether the sample-data pill is wanted.

## Data-driven residual differences

- Supplier names, invoice numbers, amounts, currencies and dates differ because the frames are
  illustrative prototypes and the application renders API values.
- The exceptions frame is 936px tall with four cards; the application renders the live queue, so
  the card count and page height differ.
- The approvals frame draws a `Claim approval` control per card. The application renders the same
  label as the card's action affordance inside the card link (a nested `<button>` inside an `<a>`
  is invalid HTML); claiming is performed on the AP processing screen the card links to.
