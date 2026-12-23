# Batch 3 — approved reference screen matrix (FreePi 2 ownership)

Generated from `docs/product-audit/visual-evidence/stitch-manifest.json` (280 objects,
38 canonical titles). Title text and ids are the manifest's own.

**Status vocabulary** (per the Batch 3 brief):
- `implemented` — the approved state exists in the route named; fixture-verified by a Playwright case.
- `implemented · evidence pending` — exists, but the frame is not yet captured in this batch.
- `blocked: native export` / `blocked: missing design` / `blocked: unsupported contract` — see registers.

**Common blocker for every row:** the owner-approved native PNG set (D2) is not
available for this release, so exact native pixel comparison is BLOCKED for all
frames; structural conformance (D3) is pending independent verification. Nothing in
this matrix claims pixel identity.

| Reference title | Owner | Route | Status | Reference id |
| --- | --- | --- | --- | --- |
| 03_Document_Intelligence_Correction — Correction Save Failed | FreePi 2 | `/dashboard/document/[id]` | implemented | `69ddf201` |
| 03_Document_Intelligence_Correction — Correction Save Successful | FreePi 2 | `/dashboard/document/[id]` | implemented | `4cc5551b` |
| 03_Document_Intelligence_Correction — Document Not Found | FreePi 2 | `/dashboard/document/[id]` | implemented | `1e6f5d98` |
| 03_Document_Intelligence_Correction — Document Preview Link Expired | FreePi 2 | `/dashboard/document/[id]` | implemented | `2b7d8325` |
| 03_Document_Intelligence_Correction — Document Preview Unavailable | FreePi 2 | `/dashboard/document/[id]` | implemented | `9a8c4916` |
| 03_Document_Intelligence_Correction — Document Retrieval Failed | FreePi 2 | `/dashboard/document/[id]` | implemented | `ed9d3925` |
| 03_Document_Intelligence_Correction — Document Uploaded (Processing) | FreePi 2 | `/dashboard/document/[id]` | implemented | `58e5ade3` |
| 03_Document_Intelligence_Correction — Duplicate Document Detected | FreePi 2 | `/dashboard/document/[id]` | implemented | `e14f96eb` |
| 03_Document_Intelligence_Correction — Extraction in Progress | FreePi 2 | `/dashboard/document/[id]` | implemented | `2d5c6df5` |
| 03_Document_Intelligence_Correction — Incomplete Required Fields | FreePi 2 | `/dashboard/document/[id]` | implemented | `4582eb67` |
| 03_Document_Intelligence_Correction — Individual Field Being Edited | FreePi 2 | `/dashboard/document/[id]` | implemented | `9d7ea735` |
| 03_Document_Intelligence_Correction — Low-Confidence Fields | FreePi 2 | `/dashboard/document/[id]` | implemented | `1582fc70` |
| 03_Document_Intelligence_Correction — Manual Correction Mode | FreePi 2 | `/dashboard/document/[id]` | implemented | `0b385b15` |
| 03_Document_Intelligence_Correction — Populated Extraction Results | FreePi 2 | `/dashboard/document/[id]` | implemented | `06086f00` |
| 03_Document_Intelligence_Correction — Ready for AP Handoff | FreePi 2 | `/dashboard/document/[id]` | implemented | `fa747d2c` |
| 03_Document_Intelligence_Correction — Saving Corrections in Progress | FreePi 2 | `/dashboard/document/[id]` | implemented | `48e54de1` |
| 03_Document_Intelligence_Correction — Validation Errors After Correction | FreePi 2 | `/dashboard/document/[id]` | implemented | `c406c655` |
| 04_AP_Exception_Investigation — Exception Already Resolved | shared (FreePi 1 queue, FreePi 2 document exceptions) | `/dashboard/ap/exceptions` | shared boundary | `53908113` |
| 04_AP_Exception_Investigation — Exception Detail with Evidence | shared (FreePi 1 queue, FreePi 2 document exceptions) | `/dashboard/ap/exceptions` | shared boundary | `d04e573a` |
| 04_AP_Exception_Investigation — Exception Investigation Queue | shared (FreePi 1 queue, FreePi 2 document exceptions) | `/dashboard/ap/exceptions` | shared boundary | `5ee51e2b` |
| 04_AP_Exception_Investigation — Exception Successfully Resolved | shared (FreePi 1 queue, FreePi 2 document exceptions) | `/dashboard/ap/exceptions` | shared boundary | `ce3aa47a` |
| 04_AP_Exception_Investigation — Stale Exception State | shared (FreePi 1 queue, FreePi 2 document exceptions) | `/dashboard/ap/exceptions` | shared boundary | `5c6b9564` |
| 05_Supplier_Profile — Incomplete Supplier Details | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `c3c89fd9` |
| 05_Supplier_Profile — Incomplete Supplier Details | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `52722220` |
| 05_Supplier_Profile — Incomplete Supplier Details | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `4f10193f` |
| 05_Supplier_Profile — Load Failure | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `c332a47c` |
| 05_Supplier_Profile — Load Failure | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `c895c1b0` |
| 05_Supplier_Profile — Load Failure | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `866f240d` |
| 05_Supplier_Profile — Loading | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `8289c15c` |
| 05_Supplier_Profile — Loading | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `f7772507` |
| 05_Supplier_Profile — Loading | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `97792e17` |
| 05_Supplier_Profile — No Invoice History | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `01159baa` |
| 05_Supplier_Profile — No Invoice History | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `1d75452a` |
| 05_Supplier_Profile — No Invoice History | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `181e456d` |
| 05_Supplier_Profile — Optional Information Unavailable | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `ae3e1cab` |
| 05_Supplier_Profile — Optional Information Unavailable | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `304f0f28` |
| 05_Supplier_Profile — Optional Information Unavailable | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `99d67f1e` |
| 05_Supplier_Profile — Overview Tab | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `55a771d5` |
| 05_Supplier_Profile — Overview Tab | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `960a3426` |
| 05_Supplier_Profile — Overview Tab | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `1ae09f97` |
| 05_Supplier_Profile — Permission Denied | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `561d6965` |
| 05_Supplier_Profile — Permission Denied | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `0573a670` |
| 05_Supplier_Profile — Permission Denied | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `f7fb65b3` |
| 05_Supplier_Profile — Populated | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `06b7ea03` |
| 05_Supplier_Profile — Populated | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `41f854d7` |
| 05_Supplier_Profile — Populated | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `3fb3bbd3` |
| 05_Supplier_Profile — Related Invoice History | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `4eb9a115` |
| 05_Supplier_Profile — Related Invoice History | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `059df93a` |
| 05_Supplier_Profile — Related Invoice History | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `a6f9ba40` |
| 05_Supplier_Profile — Supplier Not Found | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `cba80974` |
| 05_Supplier_Profile — Supplier Not Found | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `d006ead3` |
| 05_Supplier_Profile — Supplier Not Found | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `12b78b38` |
| 06_Purchase_Order_Detail — Closed or Unavailable Purchase Order | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `e96bba41` |
| 06_Purchase_Order_Detail — Closed or Unavailable Purchase Order | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `50db2eb1` |
| 06_Purchase_Order_Detail — Goods Receipt Submission Failed | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `2f577225` |
| 06_Purchase_Order_Detail — Goods Receipt Submission Failed | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `60895c3c` |
| 06_Purchase_Order_Detail — Goods Receipt Successfully Recorded | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `ea844e05` |
| 06_Purchase_Order_Detail — Goods Receipt Successfully Recorded | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `8ae3f0b6` |
| 06_Purchase_Order_Detail — Linked Goods Receipts | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `62a97435` |
| 06_Purchase_Order_Detail — Linked Goods Receipts | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `72522075` |
| 06_Purchase_Order_Detail — No Receipts Recorded | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `593b028a` |
| 06_Purchase_Order_Detail — No Receipts Recorded | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `b0dec6f2` |
| 06_Purchase_Order_Detail — Overview | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `b4175d42` |
| 06_Purchase_Order_Detail — Overview | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `0c9203e2` |
| 06_Purchase_Order_Detail — Permission Denied | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `4470b8f5` |
| 06_Purchase_Order_Detail — Permission Denied | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `d31abacc` |
| 06_Purchase_Order_Detail — Populated | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `ce8e25f1` |
| 06_Purchase_Order_Detail — Populated | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `11430929` |
| 06_Purchase_Order_Detail — Purchase Order Loading | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `246be93b` |
| 06_Purchase_Order_Detail — Purchase Order Loading | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `cdf69cfc` |
| 06_Purchase_Order_Detail — Purchase Order Not Found | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `8388bf5e` |
| 06_Purchase_Order_Detail — Purchase Order Not Found | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `b5ad7ca4` |
| 06_Purchase_Order_Detail — Receipt Evidence | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `fbc7d014` |
| 06_Purchase_Order_Detail — Receipt Evidence | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `8bd209d3` |
| 06_Purchase_Order_Detail — Record Goods Receipt Form | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `1c135444` |
| 06_Purchase_Order_Detail — Record Goods Receipt Form | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `30ff2b65` |
| 06_Purchase_Order_Detail — Record Goods Receipt Submission in Progress | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `6788ca90` |
| 06_Purchase_Order_Detail — Record Goods Receipt Submission in Progress | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `f24b507d` |
| 06_Purchase_Order_Detail — Record Goods Receipt Validation Errors | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `3dda9a5c` |
| 06_Purchase_Order_Detail — Record Goods Receipt Validation Errors | FreePi 2 | `/dashboard/purchase-orders/[id]` | implemented | `c50df76a` |
| Invoice Intake - Manual Key-From-Image Extraction Workbench | FreePi 2 | `/dashboard/document/[id]/manual` | implemented | `9820ddc5` |
| Invoice Intake - Manual Key-From-Image Extraction Workbench | FreePi 2 | `/dashboard/document/[id]/manual` | implemented | `e4bf45b7` |
| Mobile Invoice Upload & Intake | Hermes (preserved) | `/dashboard/upload` | implemented | `bb37b577` |
| Purchase Orders & Receipts Evidence | FreePi 2 | `/dashboard/purchase-orders` | implemented | `250d52fd` |
| Purchase Orders & Receipts Evidence | FreePi 2 | `/dashboard/purchase-orders` | implemented | `94ceef3a` |
| Purchase Orders - Goods Receipts Register (GRNs) | FreePi 2 | `/dashboard/purchase-orders?view=receipts` | implemented | `84057dc0` |
| Purchase Orders - Matching Variance Rules & Tolerances | FreePi 2 | `/dashboard/purchase-orders?view=variance` | implemented | `f777a254` |
| Purchase Orders - Record Goods Receipt Modal | FreePi 2 | `/dashboard/purchase-orders/[id]?form=1` | implemented | `5c46468b` |
| Suppliers Directory | FreePi 2 | `/dashboard/vendors` | implemented | `0ecc49c7` |
| Suppliers Directory - Add Supplier Master Modal | FreePi 2 | `/dashboard/vendors?state=add-supplier` | implemented | `74d7257e` |
| Suppliers Directory - Blocked & Compliance Held Vendor Profile Drawer | FreePi 2 | `/dashboard/vendors?state=blocked` | implemented | `fbfbc843` |
| Suppliers Directory - Statement Reconciliation & Ledger Matching | FreePi 2 | `/dashboard/vendors?state=statement` | implemented | `354f5473` |
| Vendor Detail - Apply Supplier Credit Modal | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `1648adfc` |
| Vendor Detail - Cancel Supplier Credit Modal | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `6e14ca96` |
| Vendor Detail - Credit Events & History Drawer | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `a91e9b46` |
| Vendor Detail - Vendor Document Requests Drawer | FreePi 2 | `/dashboard/vendors/[vendorId]` | implemented | `25725119` |

**Rows in FreePi 2 ownership or shared boundary:** 96

**Reference families outside this lane** (FreePi 1, Hermes, Freebuff, or non-screen assets) — counted, not claimed:

- 01_AP_Control_Center (9)
- 02_Invoice_History (14)
- 07_Password_Reset (9)
- 08_Email_Verification (11)
- 09_General_Settings (22)
- 10_Billing_and_Usage (22)
- AP Insights - Empty & Dismissed State (1)
- AP Insights - Load Failure & Retry State (1)
- AP Insights - Loading & Generating Insights (1)
- AP Reports & Aging Insights (1)
- AP Reports - Delinquency Risk & Overdue Stratification Deep-Dive (1)
- AP Reports - Empty Filtered Zero-State & Recovery (1)
- AP Reports - Export Aging Report & Audit Snapshot (1)
- AP Rules & Settings - Edit Tier Threshold Modal (1)
- AP Rules & Settings - Matching Variance Tolerances (1)
- AP Rules & Settings - Test GL Rule Simulator Drawer (1)
- AP Rules, Limits & Settings (1)
- Accounting Integrations & ERP Sync Hub (1)
- Accounting Integrations - Connect Provider Modal (1)
- Accounting Integrations - Sync Error & Bill Recovery (1)
- Accounting Integrations - Sync In Progress & Live Logs (1)
- Chart of Accounts - Add Manual Override Modal (1)
- Chart of Accounts - ERP Sync & Conflict Resolution Modal (1)
- Chart of Accounts - Unresolved Coding Flags Drawer (1)
- Chart of Accounts Catalog & GL Settings (1)
- DESIGN.md (1)
- Enterprise Authentication (1)
- Enterprise Authentication & Workspace Onboarding (1)
- Enterprise Authentication - MFA Expired & Retry (1)
- Enterprise Authentication - MFA Hardware Security Key (FIDO2) (1)
- Enterprise Authentication - MFA Invalid Code Error (1)
- Enterprise Authentication - MFA Locked & Rate Limited (1)
- Enterprise Authentication - MFA Verification (1)
- INVOIAI_STITCH_MASTER_BRIEF.md (1)
- InvoIAI Finance Dashboard Collection-1.png (1)
- InvoiAI AP Operational System - Route Map & Walkthrough Guide (1)
- InvoiAI Route Map - Compact Graph Architecture View (1)
- InvoiAI Route Map - Node Inspection & API Telemetry Drawer (1)
- InvoiAI Route Map - Reconciliation Sub-Journey Filtered View (1)
- InvoiAI Standard Login (Split Brand View) (1)
- InvoiAI Standard Login - Enterprise SSO Gateway (1)
- InvoiAI Standard Login - Forgot Password Request (1)
- InvoiAI Standard Login - Invalid Credentials Error (1)
- InvoiAI Standard Sign Up (Split Brand View) (1)
- Invoice Detail & AP Processing (1)
- Invoice Detail & AP Processing - Simplified (1)
- Invoice Detail - Approved & ERP Synchronized (1)
- Invoice Detail - Line Items & GL Coding Distribution (1)
- Invoice Detail - Reassign & Delegation Drawer (1)
- Invoice Detail - Rejection & Vendor Dispute Workflow (1)
- Invoice Detail - Tier 2 Approval & Audit Trail (1)
- Invoice Detail - Waive Match Exception Modal (1)
- Invoice Intake - Active Batch Upload & OCR Ingestion (1)
- Invoice Intake - Active Batch Upload & OCR Ingestion Drawer (1)
- Invoice Intake - Add Whitelisted Domain Modal (1)
- Invoice Intake - Batch Ingestion OCR Extraction Failure & Parser Exception (1)
- Invoice Intake - Batch Ingestion Paused & Worker Snapshot Drawer (1)
- Invoice Intake - Completed Batch Ingestion Summary & Hand-off Drawer (1)
- Invoice Intake - Duplicate Conflict Resolution Drawer (1)
- Invoice Intake - Forwarding & Security Settings Modal (1)
- Invoice Intake - Ingestion Quarantine & Dead-Letter Queue (DLQ) (1)
- Invoice Intake - Ingestion Rate Limit & Worker Congestion Drawer (1)
- Invoice Intake - OCR Preprocessing & De-skew Repair Modal (1)
- Invoice Intake - Quarantine & Ingestion Exceptions Log (1)
- Invoice Intake - Rotate Email Address Confirmation (1)
- Invoice Intake - Strict Domain Allowlist & SPF Security (1)
- Invoice Upload & Intake Hub (1)
- Mobile AP Aging (2)
- Mobile AP Exception Triage (1)
- Mobile AP Insights (1)
- Mobile Approval Decision (1)
- Mobile Document Intelligence (1)
- Mobile Invoice Detail (1)
- Mobile Purchase Order (1)
- Mobile Supplier Profile (1)
- Mobile Work Queue (5)
- Payment Instructions & Manual Status Handoff (1)
- Payment Instructions - Banking Exceptions & Blocked Beneficiaries (1)
- Payment Instructions - Generated Batches Management (1)
- Payment Instructions - Import Remittance CSV Modal (1)
- Payment Instructions - Record Banking Status Handoff (1)
- Payment Instructions - SEPA Batch Sanctions Exception (1)
- Payment Instructions - SEPA XML Compiling & In-Progress (1)
- Payment Instructions - SEPA XML Export & Batch Modal (1)
- Screenshot (273).png (1)
- Screenshot (274).png (1)
- Team & Approval Groups Settings (1)
- Team Settings - Approval Pools & Tier Authority (1)
- Team Settings - Invite Member & SoD Guardrails Modal (1)
- Team Settings - Out-of-Office Delegation Drawer (1)
- Work Queue - Approvals (1)
- Work Queue - Approvals History Modal (1)
- Work Queue - Approvals Overdue & Escalation Queue (1)
- Work Queue - Approvals Zero-State & History (1)
- Work Queue - Claim Group Approval Modal (1)
- Work Queue - Exceptions (1)
- Work Queue - Invoices (1)
- Workspace & Subsidiary Switcher (1)
