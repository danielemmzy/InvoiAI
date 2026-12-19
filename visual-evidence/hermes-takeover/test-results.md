# Test results — source commit 4167c7cb302b95ec32b535dd7ad480fb38ae415a

Environment: `/tmp/hermes-takeover/frontend`, Node 22, Playwright 1.65.2 (Chromium 1255).

| Check | Command | Result |
| --- | --- | --- |
| TypeScript | `npm run type-check` | pass (exit 0) |
| Lint | `npm run lint` | 0 errors, 42 warnings (all pre-existing outside changed logic; none introduced as errors) |
| Unit tests | `npm test` | 68/68 pass |
| Production build | `npm run build` | pass (exit 0) |
| Hermes regression E2E | `HERMES_REGRESSION=1 npx playwright test -c playwright.hermes.config.ts --workers=1` | 41/41 pass (2.7m) |

These E2E tests use fixture-mocked `/api/bff/**` routes and are **not authenticated staging E2E**. New/updated coverage for this candidate:

- Desktop Document Intake heading is "Invoice Upload & Intake Hub" and preserves all connection, upload, queue, duplicate and permission states.
- Mobile capture review remains reachable from the status row: opening the Intake review sheet exposes Decline & archive / Accept document and the legacy capture link, with Escape/backdrop dismissal.
- 404 document route renders within the shared layout (`.sidebar` visible) rather than an unstyled standalone shell.
- Connected intake uploads with idempotency and opens the processing document.
