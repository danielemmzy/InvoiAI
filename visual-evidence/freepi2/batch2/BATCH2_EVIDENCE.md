# Batch 2 — freePi 2 evidence register (31 boards)

Source SHA: `cb9adca` + working tree (uncommitted edits to sriFixtures/SriCaseBoards/tests) · build `qgIRXahGxKIQl4iGzbIYj`

Method: deterministic fixture lane (`visual-evidence/freepi2/batch2/capture.mjs`), real components, BFF mocked in the browser; desktop 1440x900, mobile 390x844, narrow 320x720, DPR 1.
Frames: 93 (31 boards x 3 viewports). All HTTP 200, zero horizontal overflow.

| Board | Title | Route | Desktop h1 | 390 | 320 | overflow | dependency |
|---|---|---|---|---|---|---|---|
| AP-04 | Documents · intake history | `/dashboard/history` | Invoice History | None | None | 0 | mounted |
| AP-05 | Upload and capture | `/dashboard/upload` | Invoice Intake Hub | None | None | 0 | mounted |
| AP-05M | Mobile capture review | `/dashboard/upload/capture` | Capture review | None | None | 0 | mounted |
| AP-06 | Batch ingestion and diagnostics | `/dashboard/upload/batch/diagnostics` | No batch selected | None | None | 0 | mounted |
| AP-07 | Processing / OCR wait | `/dashboard/document/doc-1` | Document Intelligence Workbench | None | None | 0 | mounted |
| AP-08 | Document workbench · review | `/dashboard/document/doc-1` | Document Intelligence Workbench | None | None | 0 | mounted |
| AP-08C | Confirm document classification | `/dashboard/document/doc-1/classify` | Confirm document classification | None | None | 0 | mounted |
| AP-09 | Manual keying / correction | `/dashboard/document/doc-1/manual` | Manual Key-From-Image Extraction Workbench | None | None | 0 | mounted |
| AP-10 | Match invoice to PO / receipt | `/dashboard/document/doc-1/ap-processing?step=matching` | Atlas Electronics | None | None | 0 | mounted |
| AP-11 | GL coding and allocation | `/dashboard/document/doc-1/ap-processing?step=coding` | Atlas Electronics | None | None | 0 | mounted |
| AP-12 | Exception resolution | `/dashboard/ap/exceptions` | AP Exceptions | None | None | 0 | mounted |
| AP-13 | Review and submit to approval | `/dashboard/document/doc-1/ap-processing?step=approval` | Atlas Electronics | None | None | 0 | mounted |
| AP-14 | Approval decision | `/dashboard/approvals` | Work Queue · Approvals | None | None | 0 | mounted |
| AP-15 | Approval history | `/dashboard/document/doc-1/approval-history` | Approval history | None | None | 0 | mounted |
| PR-05 | Supplier credits register | `/dashboard/vendors/ven-101/credits` | Supplier credits register | None | None | 0 | mounted |
| PR-05A | Record confirmed supplier credit | `/dashboard/vendors/ven-101/credits/new` | Record confirmed supplier credit | None | None | 0 | mounted |
| PR-05B | Apply credit / history | `/dashboard/vendors/ven-101/credits/cr-1` | Apply credit | None | None | 0 | mounted |
| SRI-01 | Supplier reconciliation overview | `/dashboard/ap/reconciliation` | Supplier reconciliation overview | None | None | 0 | mounted |
| SRI-01Q | All reconciliation cases | `/dashboard/ap/reconciliation/cases` | All reconciliation cases | None | None | 0 | mounted |
| SRI-02 | Advances & pro forma requests | `/dashboard/ap/reconciliation/advances` | Advances & pro forma requests | None | None | 0 | mounted |
| SRI-02R | Review deposit request / record advance | `/dashboard/ap/reconciliation/advances/request/adv-001-atlas` | Review deposit request | None | None | 0 | frozen, not mounted |
| SRI-03 | Advance allocation case | `/dashboard/ap/reconciliation/advances/adv-001-atlas` | Advance allocation case | None | None | 0 | frozen, not mounted |
| SRI-04 | Expected credits & refunds | `/dashboard/ap/reconciliation/credits` | Expected credits & refunds | None | None | 0 | partly mounted (read only) |
| SRI-05 | Expected credit / refund case | `/dashboard/ap/reconciliation/credits/cr-exp-02-meridian` | Expected credit case | None | None | 0 | not mounted |
| SRI-05A | Record a supplier claim | `/dashboard/ap/reconciliation/credits/new` | Record a supplier claim | None | None | 0 | not mounted |
| SRI-06 | Delivery versus invoicing | `/dashboard/ap/reconciliation/delivery` | Delivery versus invoicing | None | None | 0 | mounted |
| SRI-07 | Delivery / invoice discrepancy case | `/dashboard/ap/reconciliation/delivery/grni-03-nova` | Delivery / invoice discrepancy | None | None | 0 | partly mounted |
| SRI-08 | Supplier statements | `/dashboard/ap/reconciliation/statements` | Supplier statements | None | None | 0 | read unavailable |
| SRI-09 | Statement comparison case | `/dashboard/ap/reconciliation/statements/syn-stmt-atlas` | Statement comparison | None | None | 0 | not mounted |
| SRI-10 | Month-end close checklist | `/dashboard/ap/reconciliation/close` | Close checklist | None | None | 0 | read only |
| SRI-11 | Import reconciliation evidence | `/dashboard/ap/reconciliation/import` | Import reconciliation evidence | None | None | 0 | no contract |

## Frame hashes

- `AP-04.png` `89b1cb86e28d005c0b484e2b0b68612640ee19aa4aac17fb34936b197653baa0`
- `AP-05.png` `131ae9d2262f755ebf784eb8df96773f206737c7c5802fb3dcd94359d7200d7c`
- `AP-05M.png` `d209a714be56c2dbf2082ffc9efa17a34cf508673e0144356f01e29ee5a42fe6`
- `AP-06.png` `8354bf80b763c7790575166b8fec5c666ae75f6abe2e4d6af9cc858cf66b6c53`
- `AP-07.png` `63f2beb917553c73475cfc61f55f6bfd71929aea9fec67ffc2f7549672847f32`
- `AP-08.png` `63f2beb917553c73475cfc61f55f6bfd71929aea9fec67ffc2f7549672847f32`
- `AP-08C.png` `f8822fa5d7455c03f1576621a112c5475a561c1beb34991c881304682e4a02ee`
- `AP-09.png` `c932b7aa800f8554ea6b49be369ea9e9df4f829ebcd6cfafc3b869634826f5e3`
- `AP-10.png` `6e07eb747c86a1c2c2dedfbffb50b894afeb2132e14d167c2cb0713cf105c37b`
- `AP-11.png` `be885ebb39e10b4a0ae79d166541effc67826774e7000466e84a60d3d945a770`
- `AP-12.png` `b48ec410541a767a0479a23eb7552a6e452f045273f68c928b971492453f90c1`
- `AP-13.png` `54e26453739811c67097124b2b7fcd185b931a22921fe5cb3721f66639a33041`
- `AP-14.png` `45880500490ce99d55cb1eebe06e661bfbc4bc7c140abbb488abe0dc752bcfc3`
- `AP-15.png` `1dfbba147eb04d767674fd7376ca90fb1dcd050c2d15c8eddd5a1829492efcda`
- `PR-05.png` `53e78d28e04c307dcf413caa853393ef4b4d734e86776ddc5bd58cd03331d217`
- `PR-05A.png` `b13a8c46bfdd1a82bde8da1bf9055a6f3900b377fbb2e258f4fb95aa711b3911`
- `PR-05B.png` `6492ee09f633c707012ab32137ca9f4e16ea34d1233ad4e19a4f3cedbe80b152`
- `SRI-01.png` `db3343118e4a2d448de8864856fe2c667f03900de46848f50b691ed909402da8`
- `SRI-01Q.png` `5b25ffa8c28e6c0e8a077ebb16036c59ee4a826bd58c17170bdb3723aad88c23`
- `SRI-02.png` `29706a768befe05616a902a86cc50e7ba60a18cb94e36194baf4626cfc18296b`
- `SRI-02R.png` `1a0ec708f8f30be5e07ad281ee17decfd2d56f9a1aa2af1230eddb2e66b11ad9`
- `SRI-03.png` `0eb13ae1eba0630cdde756d321cda95c777e0e832c94c6045f453369c6d5b024`
- `SRI-04.png` `23666e9515fe12fa6c2f8d700ae2e99d6bf47ffa3f59914f1b18f784c9bac1d4`
- `SRI-05.png` `6bf4af99d32d6a29f063fc1f51d85b5b07d6f15952e07be4ab607bce197ec40f`
- `SRI-05A.png` `ec03fdf83251da7d17ebc1561e2dbf52be1dfe4e60416925d5a07127c0311a10`
- `SRI-06.png` `8a457a9240beec8be828eae624b0382e02d624e2490a290498cc3539429e2a57`
- `SRI-07.png` `8b046dd91c3d55ac1a203be20d915c98542ba79e89eb757b34bcf426996ad60f`
- `SRI-08.png` `42e07831204e92c9b91a1f381adab9d91c621b58db4d2d6be09f318db17134ee`
- `SRI-09.png` `8a5046218701432e07a21054de551208285057705c6fef64353a4e46eb972500`
- `SRI-10.png` `534d06cff72293a13f801af837c34649aa4021cde85e06202bca3935cefcc8bf`
- `SRI-11.png` `bc0e98d324e3bcf44a2e324843465503a4c13de3aee1e67c454da7da76af870d`
