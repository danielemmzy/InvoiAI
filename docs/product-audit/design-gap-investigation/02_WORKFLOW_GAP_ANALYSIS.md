# End-to-end workflow gap analysis

Static source analysis only; no live provider, database, email delivery, or browser workflow was exercised. “Gap” means an observed discontinuity or an unverified contract, not proof of a production incident.

## 1. Intake → extraction → AP review

**Entry:** `/dashboard/upload` (also reached from invoice/work queue surfaces). **Contracts:** `POST /api/v2/documents`, `/documents/batch`, document list/summary, workflow/intelligence, capture patch, analyze/OCR/retry, and `/api/v2/ap/email-address` plus rotate/inbound routes.

**Supported path:** select/upload PDF or image; API validates accepted files and duplicate conflicts; document status and extraction details can be opened; capture corrections and retry/reprocess actions are exposed in the document flow. Single and batch upload responses exist.

**Gaps:** there is no persistent batch resource/status history, pause/resume, or batch-level recovery contract. Upload batch response is not a monitor. Email forwarding address exists, but sender-domain allowlist and security-policy management, quarantine listing/release, intake-event history, and DLQ review are not exposed. A duplicate response with an allow-duplicate path is not a separate durable conflict-resolution workflow. Upload success does not prove OCR completion or extraction correctness. Keep scanning, auth-policy and quarantine checks server-enforced.

**UI continuity/state needs:** per-file validation/progress/failure; accepted vs processing distinction; duplicate conflict with source invoice context; extraction queued/processing/failed/retry; missing/low-confidence fields; correction saving/saved/failure; return to same invoice and saved step. Manual keying is supported only where actual capture fields exist; no deskew manipulation contract was found.

## 2. Document intelligence/review

**Entry:** `/dashboard/document/[id]`. **Contracts:** document detail, signed/source document URL in intelligence response, workflow/intelligence, capture options/patch, analyze, review, OCR and retry.

**Supported:** document preview URL and extracted/structured data types are modeled in the client; capture corrections and processing state are represented. **Unverified/limited:** source URL availability/expiry, confidence semantics and field-level provenance should be checked against response schemas; preview availability is not guaranteed for every document. OCR text or an AI summary must not be presented as verified accounting evidence. There is no general invoice audit-log endpoint; workflow and approval history are narrower sources.

**Missing step:** a clearly evidenced handoff from extraction correction to AP processing, retaining invoice ID, return destination, and saved-work state. Show a truthful unavailable/error state if the source preview or extraction is absent.

## 3. Matching and GL coding

**Entry:** invoice processing route. **Contracts:** AP prepare/select/run/status, PO evidence, receipts by PO, coding list/update/approve, chart of accounts and coding rules.

**Supported:** choose available PO/receipt evidence; run supported matching; update line coding; retrieve coding/accounts. PO APIs expose headers, while receipt rows may be available. The current contract does not establish full PO line-item comparison or a computed variance for every design state.

**Gaps:** no matching-tolerance read/write contract and no coding-rule simulation/dry-run contract. Don’t derive unsupported variance amounts or equate AI/rule suggestion with a human-approved GL code. The AP design note is “Review requested”; it is not a product-owner approved replacement design.

## 4. Exception triage and resolution

**Entry:** Work Queue Exceptions or `/dashboard/ap/exceptions`, then invoice processing context. **Contracts:** paginated exception queue, by-document exceptions, resolve and waive.

**Supported:** exceptions can be listed and actions are represented by endpoints. Resolution and waiver are distinct actions; waiver requires a reason per product rules and needs eligible permission/audit handling.

**Gaps:** queue contract does not necessarily support free-text search or export; there is no general audit-log API. Every queue action must preserve the chosen invoice/exception context and return to the right queue. Distinguish issue correction + re-evaluation from a waiver. Never imply AI decides exception outcomes. Confirm statuses/reasons persist when revisiting.

## 5. Approval

**Entry:** `/dashboard/approvals` or Work Queue Approvals. **Contracts:** pending/overdue/history/decision, group claim, rules/groups/members, organization authority/delegation.

**Supported:** human approve/reject decisions, history events, overdue listing and group claim have API surfaces. Amount limits and segregation-of-duties constraints are product requirements.

**Gaps:** no general “reassign this pending step” endpoint was found; creating a delegation is not direct reassignment. Rejection/dispute lifecycle is not the same as recording an approval rejection. Keep approval history from the workflow history endpoint; don’t claim a general invoice audit trail. Decision screens need action eligibility, required comment/confirmation where contract requires, in-flight state and refresh consistency.

## 6. Purchase orders and goods receipts

**Entry:** supplier detail → PO list/detail → receipt evidence → invoice matching. **Contracts:** PO list/detail/create/update, list receipts per PO, create receipt, matching evidence.

**Supported:** PO headers and receipt create/list have route surfaces; supplier/PO relationships can provide navigation. **Gaps:** current contract does not expose receipt update/delete, and no CSV receipt-import route was found. PO line-level data is not guaranteed by the observed PO API; don’t fabricate direct line comparisons. Receipt entry needs validation/permission/error states and must preserve partial-delivery allocations where data supports them.

## 7. Suppliers

**Entry:** `/dashboard/vendors` → `/dashboard/vendors/[vendorId]`. **Contracts:** vendor list/detail/create/update/delete, block/preferred, statement read, credits/document-request actions.

**Supported:** internal supplier master and related AP context. **Gaps:** statement endpoint is read-only; no statement upload/import/matching/settlement mutation. External compliance, sanctions, tax, or bank verification is not evidenced. Supplier “risk” fields must retain their actual provenance and not imply external validation.

## 8. Accounting provider sync

**Entry:** accounting settings/integration page → approved invoice provider writeback → invoice sync status/recovery. **Contracts:** provider connect/callback/list, vendor sync, disconnect; generic create-bill; integration webhooks.

**Supported:** current router exposes QuickBooks and Xero auth paths; roadmap release direction has shifted in historical sections. The current approved provider set must be reconciled before UI claims. **Gaps:** no Sage connector route in current router; no shared sync history/retry query contract identified in the prior ticket review; no provider-independent recovery UI data sufficient for mocked live logs. The existence of generic create-bill does not prove successful provider writeback or safe retries. Ticket 39 is intended to own shared sync history/retry contract.

## 9. Payment instruction and manual status

**Entry:** approved invoice/payment queue → prepare instruction/export → customer-reported event. **Contracts:** payment queue, evaluate/override, instruction list/create/events/cancel/reconcile, export where supported.

**Supported:** preparation and manual status/event handling only. **Gaps/out of scope:** no transfer execution, bank custody, SEPA/XML execution or verified bank settlement. No persistent payment batch lifecycle unless D12 Option B is approved; interim Ticket 31 only permits deterministic export groupings. Do not label customer-reported status as independently verified.

## 10. AP reporting and insights

**Entry:** AP dashboard, aging, insights. **Contracts:** summary/invoices/top vendors/aging and insights list/generate/dismiss.

**Supported:** operational summaries and aging; insights can be advisory. **Gaps:** no immutable aging snapshot/audit export endpoint and no verified delinquency-risk stratification endpoint. Report currency/date definitions and freshness where supplied; don’t invent counts, snapshots, or risk classifications.

## 11. Workspace administration and identity

**Entry:** login/signup/verification/MFA/onboarding/workspace/settings/team. **Contracts:** auth_v2, onboarding draft/complete, workspaces, members, authorities/roles/delegations/SOD, organization settings.

**Supported:** email/Google/TOTP, workspace-scoped membership, invitations and role/authority surfaces exist in code. **Gaps:** FIDO2/security-key and generic SAML/SSO Stitch states are not supported by the current auth contract. Permission denial/read-only states need to reflect server authority, not merely hide buttons. Keep workspace and user state separate.

## Product/scope exclusions

No AR lifecycle, vendor self-service portal, mobile receiving, bank execution, automated sanctions/bank verification, broad enterprise SSO, speculative ERP providers, or AI approval. Personal finance stays out of AP navigation. Architecture-map Stitch artifacts are not live product workflows.
