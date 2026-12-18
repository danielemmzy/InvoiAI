# Batch 01 — functional intake/capture slice; visual acceptance remains OPEN

Application source: `58bd7246e00e54c865f8f49a52ea6d2a31bdff16`.
Reference baseline: `3ee14366a4905aaffa0634b9532ea26c59951dbd`.

## Working behavior exercised

- A single upload carries the existing idempotency key and opens the returned document, rather than losing the journey in History.
- Capture status polls through processing to extracted values.
- Corrections PATCH only changed header/amount fields; they do not overwrite line items, coding, allocations or capture overrides. Successful saves retrieve the latest document and invalidate workspace-scoped AP read models.
- Invalid amounts do not submit. A server conflict retains the draft and does not display success.
- 404, permission denial and retrieval outage remain distinct states.
- Expired source links request a fresh authorized intelligence response; no static invoice or reference screenshot substitutes for the source.
- Suspected duplicates and incomplete required values cannot be handed off to AP from this surface.
- Intake acceptance remains distinct from financial approval. AP handoff is navigation, not an automatic matching/approval/sync mutation.
- Mobile Capture Review uses directly editable captured values and persistent save/continue controls, rather than a shrunken desktop form.
- Email address reads/setup/rotation use the existing endpoints. The rotation dialog states its consequences. No allowlist, SPF setting, quarantine-release, worker-pause, repair or DLQ action is simulated.

## Execution evidence

All of these were executed locally; none is a claim of CI or hosted/backend acceptance.

- `npm test`: 68 passed, 0 failed.
- `HERMES_REGRESSION=1 npx playwright test -c playwright.hermes.config.ts`: 34 passed, 0 failed against the local production build, one worker. Includes 13 new capture/intake tests and 21 inherited regression tests.
- `npm run type-check`: passed.
- `npm run lint`: 0 errors, 40 warnings. One new warning is intentional direct rendering of the authorized source image; using a shared image optimizer/cache for signed customer documents is not introduced here.
- `NODE_OPTIONS=--max-old-space-size=1536 nice -n 15 npm run build -- --webpack`: passed. Initial build exposed the intake useSearchParams/Suspense issue; it was corrected in `e263b94` and the full build was rerun successfully.
- A local dependency copy with the identical package-lock hash replaced the initial cross-worktree dependency symlink. The final standalone build had no outside-tracing-root warning. The generated standalone server was actually launched on loopback `127.0.0.1:3231`, with public/static assets copied into the generated artifact. No deployment took place.
- `HERMES_EVIDENCE=1 npx playwright test -c playwright.hermes.config.ts --grep 'evidence frame'`: 8 passed. Six desktop frames and two mobile viewport captures, DPR 2, no application screenshot edits. Zero captured page exceptions.
- `tools/compare.py`: 8 equal-dimension comparisons generated; original reference SHA-256 values verified; no normalization, registration, cropping, resizing, stretching or masking. Side-by-side images are exactly twice the original width.

## Visual review — explicitly NOT accepted

Every published frame has open material discrepancies. Low whole-frame difference percentages are dominated by pale background and do not establish fidelity.

- Desktop populated capture: current shared shell/navigation and extra contextual back control differ; workbench starts too low; no source is supplied by the initial fixture; field confidence badges are absent because no per-field score is available; action placement and intake gate differ.
- Manual correction: the reference uses a compact context strip, full-height split workbench, separate header/amount/line-item sections, PO reference and fixed save footer. The current eight-field editor does not reproduce that state. Legacy detailed capture editing remains available; this state stays OPEN.
- Processing: current split panes/notice do not reproduce the reference's extracting-state composition and skeletons. Current status progression is functional only.
- Not-found: the approved reference is standalone, with a centered bordered card, error pill and footer. The initial implementation still includes the shared shell and lacks the card. This is a dependency-ready surface correction, not a shared-layout change.
- Retrieval failure: reference card placement, cloud-off icon, heading, context strip and action order differ. Current retry/error distinction works, but visual reproduction remains OPEN.
- Mobile capture: form hierarchy and fixed action controls were corrected after inspecting the first comparison. Shared chrome and extra contextual-back row remain wrong; the fixture lacks the illustrative/source preview, invoice/date values are not fully equivalent, and native date rendering differs. No fake preview is introduced to hide that difference.
- Intake desktop/mobile: shared chrome remains wrong; queue fixtures are not reference-equivalent; some reference statements (TIFF/25 MB, OCR engine version, parser health, fleet counts, pre-check claims) are not supported by the published contracts and are not fabricated. The recovered HTML and image for the main intake ID also differ structurally, so canonical generation remains unresolved.

## Ownership checkpoint

FreePi 1 published `22151ad` and contract `ecb5a5e` while this slice was being built. Their contract explicitly calls the shared design system a candidate pending independent visual approval. It has been read, but its shell is not silently promoted to an approved dependency. No shared layout/global CSS file was edited. The candidate's 256px Work Queue rail differs from the 240px Family 03 reference rail; route variants require owner coordination.

Shared upload-hook changes are additive navigation options only. Existing UploadZone, legacy upload and personal-import callers preserve their original default navigation. No frozen AP action policy, financial MFA, matching dispatch, BFF, ERP retry or reconciliation implementation was edited.

## Remaining work, not an external-blocker claim

The full 75-object/74-title register remains in progress. This batch does not finish AP Processing, families 01/02/04, intake drawers, all Family 03 structures or all five mobile surfaces. Their dependency-ready visual implementation must continue. Live persistence, tenant/ownership/permission enforcement, approval authority/MFA and provider handoff still require approved authenticated backend acceptance; local BFF fixtures do not prove them.
