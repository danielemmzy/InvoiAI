# UI state inventory

Apply states only where a route/action can actually reach them. These are audit requirements, not a mandate to add speculative controls. Existing shared `PageState`, `EmptyState`, `Toast`, `Spinner`, modal and React Query patterns should be reused.

| Surface/action | Required states | Rationale / evidence |
|---|---|---|
| Work Queue invoice/exception/approval views | initial loading; request error/retry; empty queue; empty filtered/search result; stale/refreshing; pagination/cursor loading; no-action/read-only; permission denied | Separate endpoint requests and capabilities; never show fabricated combined counts. Search/export should only appear when supported. |
| Invoice list/history | loading; empty; no filters match; error/retry; partial/missing supplier/date/currency; processing vs review distinction; pagination | Documents list/summary contracts; missing fields are valid data cases. |
| Upload single/batch | selecting/uploading per file; invalid type/size; duplicate conflict; partial batch failure; accepted/queued; upload error/retry; quota/permission denial; canceled/abandoned local transfer | Upload API supports results and duplicate conflict; no persistent batch monitor. Do not imply durable batch progress beyond response/document status. |
| Forwarding address | loading/unconfigured; copy feedback; rotate confirmation; rotating/failure/success; permission denied | Address and rotation routes exist; separate from unsupported domain allowlist controls. |
| Document preview/extraction | loading; expired/unavailable source URL; preview error; extraction queued/processing/complete/failed; missing fields; low-confidence only if provided; partial structured data; retry; stale extraction | Intelligence response supports source URL and extraction state; never invent field confidence/provenance. |
| Capture correction | read-only; editing; field validation; saving; saved; save conflict/failure/retry; unsaved changes; permission denied | Capture patch exists; financial edits may affect approval/validation and need clear persisted outcome. |
| AP matching | evidence loading/unavailable; no PO; no receipts; selected evidence; processing; complete; failure/retry; unsupported comparison; out-of-tolerance only when backend supplies it; stale evidence | PO header/receipt/matching APIs have limits; do not invent variance or lines. |
| GL coding | no lines; incomplete line; suggested vs human-selected account; saving/saved/failure; invalid/deactivated account; read-only/permission denied; approval invalidated/reapproval where backend status says so | Line coding and COA APIs exist; keep AI suggestion distinct from human authority. |
| Exception queue/detail | queue loading/error/empty/no filters; open/resolved/waived distinct; resolve confirmation/action in flight/success/failure; waiver reason validation/in-flight/success/failure; read-only/permission denial | Resolve and waive are separate API actions; keep reason/actor/time only when returned. |
| Approvals | pending/overdue/history/empty; claimed/unclaimed; decision eligibility; approval/rejection confirmation if required; comment validation; in-flight; success/failure; stale step/already decided; permission/SOD denial | Queue/history/claim/decision APIs. Avoid offering unsupported direct reassignment. |
| PO and receipt | list/detail loading/empty/error; missing supplier/line detail; receipt form validation/saving/success/failure; partial receipt when actual quantity data exists; unsupported edit/delete; permission denied | PO and receipt APIs are not equal to a full procurement module. |
| Supplier | list/detail loading/empty/error; blocked/preferred state; save validation/success/failure; statement unavailable/read-only; no invoices/POs; permission denied; credit invoice search/loading/error/empty/pagination; currency-filtered candidate; amount exceeds available credit; server rejects bill balance/status; cancel reason too short; mutation pending/success/failure; repeated submit | Master CRUD and blocked/preferred exist; statement read is not reconciliation. Credit APIs validate tenant/vendor/currency/AP status and remaining bill/credit balance; UI cannot infer bill balance. Apply/cancel dialogs are provisional pending dedicated Stitch designs. |
| Integration/sync | disconnected/connected; OAuth pending/cancel/error; permission denied; sync in progress only if returned; provider error; retry available only if contract; stale status; unsupported provider | Current provider routes and writeback evidence are limited; no fake live logs. |
| Payment instructions | preparation validation; export success/failure; customer-reported status; event history empty/error; cancel/reconcile errors; permission denied; no transfer/settlement claim | Roadmap explicitly excludes execution. Persistent batch lifecycle is conditional D12. |
| Aging/insights | loading/error/empty/no range data; unsupported snapshot; generated insight loading/error; dismiss confirmation/outcome; stale data | Summary/aging/insight APIs exist; snapshot/delinquency APIs not verified. |
| Settings/members/onboarding | loading; empty; unsaved edits; validation; save success/failure; invitation pending/expired; role/authority permission denial; onboarding draft/resume/complete/error | Workspace and access APIs exist; don’t imply unsupported provider capability. |
| Auth/MFA | invalid credentials; OTP invalid/expired/rate-limited; resend cooldown; recovery; MFA enrollment/challenge/failure; session expiry; provider cancellation/error | Auth exports and backend routes cover supported email/Google/TOTP flows. FIDO2 design state is unsupported. |

## Cross-cutting state rules

- Do not announce success before the server confirms a mutation.
- On network failure, preserve user-entered values where safe and make retry semantics explicit; don’t duplicate non-idempotent submissions.
- Show stale data as stale when a refresh fails; do not quietly relabel it current.
- Display action denial from the server and maintain invoice/queue context.
- Never use illustrative Stitch records as fallback production data.
- Use accessible labels, keyboard focus, and reduced-motion-compatible feedback consistent with existing components.
- Mobile layout states require dedicated Stitch references before visual changes; current adaptations are provisional and frozen for this audit.
