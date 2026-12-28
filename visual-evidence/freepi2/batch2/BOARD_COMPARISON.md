# Batch 2 — board-level comparison (31 boards)

Generated: 2026-12-28T16:14:18.050Z

Source SHA: `1e7d9c27d91289f8bb31e13c597bedb9de63c670` · build `kVeBCw5lPzo38pmKB0r2R` · implementation tree dirty: false

Reference: Premium V3 Screen Review PDF sha256 `1feb7a4984bd841845194f9c733ed7ab11a121a53c48cb2b8ee3f4f9e5046fb7` (51 pages). Panel crops from `boards-v2` (1440 px wide).

Method: reference panel and desktop capture are both normalised to 512×320 and compared per RGB triplet. `exact %` = share with L1 delta < 6; `mean Δ` = mean absolute RGB difference. A high score is necessary but not sufficient; the board copy and geometry were also checked against the PDF text/vector positions and browser DOM measurements.

| Board | Title | Route | Exact % | Mean Δ | Frames | HTTP 200 | Overflow |
| --- | --- | --- | ---: | ---: | ---: | --- | --- |
| AP-05M | Mobile capture review | `/dashboard/upload/capture` | 85.3 | 5.39 | 3 | yes | 0 |
| PR-05A | Record confirmed supplier credit | `/dashboard/vendors/ven-101/credits/new` | 84.4 | 4.79 | 3 | yes | 0 |
| AP-15 | Approval history | `/dashboard/document/doc-1/approval-history` | 83.1 | 5.48 | 3 | yes | 0 |
| AP-07 | Processing / OCR wait | `/dashboard/document/doc-2` | 80.3 | 6.35 | 3 | yes | 0 |
| AP-14 | Approval decision | `/dashboard/approvals` | 80.3 | 5.5 | 3 | yes | 0 |
| PR-05B | Apply credit / history | `/dashboard/vendors/ven-101/credits/cr-1` | 78.6 | 5.64 | 3 | yes | 0 |
| AP-05 | Upload and capture | `/dashboard/upload` | 77.2 | 6.49 | 3 | yes | 0 |
| SRI-01Q | All reconciliation cases | `/dashboard/ap/reconciliation/cases` | 75.9 | 5.99 | 3 | yes | 0 |
| AP-04 | Documents · intake history | `/dashboard/history` | 75.8 | 6.07 | 3 | yes | 0 |
| AP-09 | Manual keying / correction | `/dashboard/document/doc-1/manual` | 75.5 | 6.31 | 3 | yes | 0 |
| SRI-02 | Advances & pro forma requests | `/dashboard/ap/reconciliation/advances` | 74.2 | 7.39 | 3 | yes | 0 |
| AP-13 | Review and submit to approval | `/dashboard/document/doc-1/ap-processing?step=approval` | 73.3 | 8.41 | 3 | yes | 0 |
| AP-06 | Batch ingestion and diagnostics | `/dashboard/upload/batch?ids=doc-b1,doc-b2,doc-b3,doc-b4&name=B-001` | 72.4 | 8.43 | 3 | yes | 0 |
| SRI-06 | Delivery versus invoicing | `/dashboard/ap/reconciliation/delivery` | 70.8 | 7.93 | 3 | yes | 0 |
| SRI-05A | Record a supplier claim | `/dashboard/ap/reconciliation/credits/new` | 66.3 | 8.47 | 3 | yes | 0 |
| SRI-11 | Import reconciliation evidence | `/dashboard/ap/reconciliation/import` | 65.4 | 8.45 | 3 | yes | 0 |
| AP-11 | GL coding and allocation | `/dashboard/document/doc-1/ap-processing?step=coding` | 65.2 | 9.1 | 3 | yes | 0 |
| AP-12 | Exception resolution | `/dashboard/ap/exceptions` | 65.1 | 8.04 | 3 | yes | 0 |
| SRI-10 | Month-end close checklist | `/dashboard/ap/reconciliation/close` | 64.4 | 10 | 3 | yes | 0 |
| SRI-08 | Supplier statements | `/dashboard/ap/reconciliation/statements` | 64.3 | 8.23 | 3 | yes | 0 |
| PR-05 | Supplier credits register | `/dashboard/vendors/ven-101/credits` | 63.4 | 7.96 | 3 | yes | 0 |
| AP-10 | Match invoice to PO / receipt | `/dashboard/document/doc-1/ap-processing?step=matching` | 61.6 | 9.91 | 3 | yes | 0 |
| AP-08C | Confirm document classification | `/dashboard/document/doc-1/classify` | 61.1 | 10.71 | 3 | yes | 0 |
| SRI-02R | Review deposit request / record advance | `/dashboard/ap/reconciliation/advances/request/adv-001-atlas` | 59.4 | 11.08 | 3 | yes | 0 |
| AP-08 | Document workbench · review | `/dashboard/document/doc-1` | 56.7 | 11.74 | 3 | yes | 0 |
| SRI-04 | Expected credits & refunds | `/dashboard/ap/reconciliation/credits` | 55.5 | 10.05 | 3 | yes | 0 |
| SRI-07 | Delivery / invoice discrepancy case | `/dashboard/ap/reconciliation/delivery/grni-03-nova` | 55 | 11.57 | 3 | yes | 0 |
| SRI-03 | Advance allocation case | `/dashboard/ap/reconciliation/advances/adv-001-atlas` | 53.3 | 11.52 | 3 | yes | 0 |
| SRI-09 | Statement comparison case | `/dashboard/ap/reconciliation/statements/syn-stmt-atlas` | 53.2 | 10.84 | 3 | yes | 0 |
| SRI-01 | Supplier reconciliation overview | `/dashboard/ap/reconciliation` | 44.6 | 29.91 | 3 | yes | 0 |
| SRI-05 | Expected credit / refund case | `/dashboard/ap/reconciliation/credits/cr-exp-02-meridian` | 40.7 | 12.98 | 3 | yes | 0 |

## Causes of remaining difference (honest)

- **SRI-01** compares low because the approved panel has a dark hero header; the current canonical `PageHeader` is light. This needs an approved shared hero variant in `BoardKit`/`v3` — no shared kit file was changed in this pass.
- **Dependency states**: AP-08C, SRI-02R, SRI-03, SRI-05, SRI-05A, SRI-07, SRI-08, SRI-09, SRI-10, SRI-11 render their contract/evidence notices and disabled writes as required; the approved synthetic panels do not include those notices.
- **Fixture data differences**: SRI-04, SRI-06, SRI-08, SRI-10 and the SRI case boards draw only what the mounted v1 read returns; where the read is unavailable the board states unavailable instead of copying the illustrative reference figure.
- **Honest extra controls/notices**: AP-12 keeps the MFA/permission requirement, AP-08 keeps the authorized-preview unavailable state, PR-05 keeps the missing-currency warning, AP-11 keeps the postable-account guard note.
- **SRI-03** now shows the real advance arithmetic from the recorded applications (GBP 5500 applied, GBP 500 remaining), not the illustrative 3,000/9,000/3,000; its proposed payable for INV-1001 is still GBP 9,000.
- **AP-06** was implemented in this pass on `/dashboard/upload/batch?ids=...&name=B-001` (the approved batch board); the legacy telemetry console remains reachable with `?view=telemetry` and diagnostics at `/dashboard/upload/batch/diagnostics`.
- **AP-07 / AP-08** use two synthetic document states (`doc-2` processing, `doc-1` review-ready) so both approved states are shown with the same route pattern.
