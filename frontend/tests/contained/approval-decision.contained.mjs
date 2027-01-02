/**
 * Bounded, contained, synthetic approval journey — READY-06-08.
 *
 * Runs against a contained frontend (FreePi 1 lane: http://localhost:3141)
 * wired to the real contained backend on 127.0.0.1:8897 with the shared
 * synthetic authentication lane. Every account, workspace and document here is
 * synthetic. The owner's pending invoice (`SYN-INV-A-1002`) is never read,
 * decided or replayed by this journey.
 *
 * What is real here:
 *   1. Tenant B password + real TOTP login, and a real step-up challenge;
 *   2. the published pending fixture SYN-INV-B-7301 is still pending, undecided
 *      and authorized (readiness ready, queue step present, history empty);
 *   3. ONE approval decision through the real approvals screen, carrying the
 *      exact workflow/step/version binding and its exact-attempt id;
 *   4. durable readback: exactly one `document.approved` history row for this
 *      step, matching attempt id, actor and step;
 *   5. no duplicate effects: replaying the same exact attempt is answered as a
 *      replay, and the history still carries exactly one decision row.
 *
 * What is verified here is the approval record: the single committed decision
 * history row for this exact step, actor and attempt. Ledger, audit-log and
 * bridge effects are named by the backend owner's own report and are NOT
 * verified by this journey — the receipt distinguishes the two.
 *
 * The verdict is the exit code: anything other than the accepted outcome below
 * exits nonzero.
 *
 * Usage:
 *   node tests/contained/approval-decision.contained.mjs [baseUrl] [outFile]
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

/** The same RFC 6238 code the shared helper computes; nothing is bypassed. */
function totp(base32, step = 30) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const character of String(base32).toUpperCase().replace(/=+$/, "")) {
    bits += alphabet.indexOf(character).toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  const counter = Math.floor(Date.now() / 1000 / step);
  const buffer = Buffer.alloc(8);
  buffer.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buffer.writeUInt32BE(counter >>> 0, 4);
  const digest = crypto.createHmac("sha1", Buffer.from(bytes)).update(buffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  return String((((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3]) % 1000000).padStart(6, "0");
}

const here = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(here, "../..");
const require = createRequire(path.join(frontendRoot, "package.json"));
const { chromium } = require("@playwright/test");

const HELPER = "/home/developer/invoiai-v3-handoff/runtime-auth/login.mjs";
const base = process.argv[2] ?? "http://localhost:3141";
const outFile = process.argv[3] ?? path.join(frontendRoot, "..", "docs/product-audit/visual-evidence/particle1-v3/ap-ready-06-08-20270101/contained-journey.json");

/** The published synthetic Tenant B fixture. Never the owner's SYN-INV-A-1002. */
const OWNER_PENDING_INVOICE = "SYN-INV-A-1002";
const FIXTURE_INVOICE = "SYN-INV-B-7301";
const FIXTURE_DOCUMENT = "f14eccd0-afc3-40f3-89d9-48887bde29ad";
const FIXTURE_STEP = "e961956b-13af-4a8e-8c7e-d9d45afa56cc";
const FIXTURE_WORKFLOW = "e32eb83e-90f5-47e5-9ea1-31ac82b8522d";
const FIXTURE_USER = "03cfcbe2-e8d8-448f-b19a-05b70ca8427f";
const TENANT = "B";
const report = { base, tenant: TENANT, started_at: new Date().toISOString(), steps: [], decision: null, duplicate_check: null };

function step(name, detail) {
  report.steps.push({ name, detail, at: new Date().toISOString() });
  console.log(JSON.stringify({ step: name, ...detail }));
}

async function bff(page, pathname, init) {
  return page.evaluate(async ({ pathname: p, init }) => {
    const response = await fetch(p, init ?? { headers: { accept: "application/json" } });
    let body = null;
    try { body = await response.json(); } catch { body = null; }
    const outcome = response.headers.get("x-approval-attempt-outcome");
    return { status: response.status, body, outcome };
  }, { pathname, init });
}

const { loginSynthetic, tenantCredentials } = await import(HELPER);
const browser = await chromium.launch();
let failed = null;

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const landed = await loginSynthetic(page, { tenant: TENANT, base });
  step("tenant-login", { landed, mfa: "real TOTP" });

  // ── Preconditions: setup ready and the published fixture still pending ───
  const readiness = await bff(page, "/api/bff/approvals/readiness");
  const ready = {
    status: readiness.status,
    can_approve: readiness.body?.can_approve ?? null,
    rules_configured: readiness.body?.rules_configured ?? null,
    approval_ready: readiness.body?.approval_ready ?? null,
    invoice_status: readiness.body?.invoice?.caller_status ?? null,
    mfa_step_up_required: readiness.body?.mfa_step_up_required ?? null,
  };
  step("readiness", ready);

  const queue = await bff(page, "/api/bff/approvals");
  const rows = Array.isArray(queue.body) ? queue.body : [];
  const fixture = rows.find((row) => row.document_number === FIXTURE_INVOICE) ?? null;
  const pendingMatch = Boolean(
    fixture &&
    fixture.document_number === FIXTURE_INVOICE &&
    fixture.step_id === FIXTURE_STEP &&
    fixture.document_number !== OWNER_PENDING_INVOICE,
  );
  step("fixture-pending", {
    queue_status: queue.status,
    queue_size: rows.length,
    found: Boolean(fixture),
    document: fixture?.document_number ?? null,
    step_id: fixture?.step_id ?? null,
    workflow_id: fixture?.workflow_id ?? null,
    amount: fixture ? `${fixture.total_amount} ${fixture.currency}` : null,
  });

  const before = await bff(page, `/api/bff/approvals/document/${FIXTURE_DOCUMENT}/history`);
  const beforeEntries = Array.isArray(before.body) ? before.body : [];
  const beforeStep = beforeEntries.flatMap((entry) => entry.steps ?? []).find((s) => s.id === FIXTURE_STEP) ?? null;
  const beforeEvents = beforeEntries.flatMap((entry) => entry.history ?? []);
  step("fixture-history-before", {
    status: before.status,
    decision: beforeStep?.decision ?? null,
    decision_events: beforeEvents.filter((event) => ["document.approved", "document.rejected"].includes(event.action)).length,
  });

  const authorized = Boolean(
    ready.status === 200 &&
    ready.can_approve === true &&
    ready.rules_configured === true &&
    ready.approval_ready === true &&
    ready.invoice_status === "ready",
  );
  const pending = Boolean(pendingMatch && beforeStep?.decision === "pending" && beforeEvents.length === 0);

  if (!authorized || !pending) {
    report.blocked = {
      reason: !authorized ? "fixture is not authorized for the contained journey" : "fixture is not pending/undecided; not decided again",
      authorized,
      pending,
    };
    step("decision-skipped", report.blocked);
  } else {
    // A fresh step-up is required before the route accepts a decision.
    if (ready.mfa_step_up_required) {
      await page.goto(`${base}/mfa?step_up=1`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(2500);
      const creds = tenantCredentials(TENANT);
      const field = page.locator('#authenticator-code, input[autocomplete="one-time-code"], input[inputmode="numeric"]').first();
      if (await field.count()) {
        await field.fill(totp(creds.totp_secret));
        await page.locator('button[type="submit"]').first().click();
        await page.waitForTimeout(3500);
      }
      const after = await bff(page, "/api/bff/approvals/readiness");
      step("mfa-step-up", { mfa_step_up_required: after.body?.mfa_step_up_required ?? null, landed: page.url() });
    }

    // Capture the one decision request that leaves the browser.
    const decisionRequests = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && /\/api\/bff\/approvals\/.+\/decide$/.test(new URL(request.url()).pathname)) {
        decisionRequests.push({ url: request.url(), body: request.postDataJSON() });
      }
    });

    await page.goto(`${base}/dashboard/approvals?approvalStep=${FIXTURE_STEP}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(3000);
    await page.getByLabel("Decision note").fill("Contained synthetic approval — exact attempt, durable readback, no duplicate effects.");
    await page.getByRole("button", { name: "Approve", exact: true }).first().click();
    await page.getByRole("button", { name: "Confirm approval" }).click();
    await page.waitForTimeout(4500);

    const sent = decisionRequests[0] ?? null;
    report.decision = {
      requests: decisionRequests.length,
      attempt_id: sent?.body?.attempt_id ?? null,
      decision: sent?.body?.decision ?? null,
      comment: sent?.body?.comment ?? null,
      step_id: FIXTURE_STEP,
      document: FIXTURE_INVOICE,
    };
    step("decision-sent", {
      requests: decisionRequests.length,
      has_attempt_id: Boolean(sent?.body?.attempt_id),
      decision: sent?.body?.decision ?? null,
    });

    // ── Durable readback: one decision row, matching attempt/actor/step ─────
    const history = await bff(page, `/api/bff/approvals/document/${FIXTURE_DOCUMENT}/history`);
    const entries = Array.isArray(history.body) ? history.body : [];
    const steps = entries.flatMap((entry) => entry.steps ?? []);
    const hit = steps.find((s) => s.id === FIXTURE_STEP) ?? null;
    const events = entries.flatMap((entry) => entry.history ?? []);
    const decisionEvents = events.filter((event) => ["document.approved", "document.rejected"].includes(event.action));
    const matching = decisionEvents.filter((event) =>
      event.action === "document.approved" &&
      event.step_id === FIXTURE_STEP &&
      event.actor_id === FIXTURE_USER &&
      event.metadata?.attempt_id === sent?.body?.attempt_id,
    );
    const workflows = entries.map((entry) => entry.workflow ?? {});
    const workflow = workflows.find((w) => w.id === FIXTURE_WORKFLOW) ?? null;
    report.decision.readback = {
      history_status: history.status,
      step_decision: hit?.decision ?? null,
      workflow_status: workflow?.status ?? null,
      decision_events: decisionEvents.length,
      matching_attempt_events: matching.length,
      event_id: matching[0]?.id ?? null,
      event_action: matching[0]?.action ?? null,
      event_actor_matches: matching.length === 1,
      event_step_matches: matching.length === 1,
    };
    step("durable-readback", report.decision.readback);

    // ── No duplicate effects: replay the exact attempt once ────────────────
    let replay = { status: null, outcome: null };
    if (sent?.body?.attempt_id) {
      const response = await page.evaluate(async ({ stepId, body }) => {
        const res = await fetch(`/api/bff/approvals/${stepId}/decide`, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify(body),
        });
        let data = null;
        try { data = await res.json(); } catch { data = null; }
        return { status: res.status, outcome: res.headers.get("x-approval-attempt-outcome"), data };
      }, { stepId: FIXTURE_STEP, body: sent.body });
      replay = { status: response.status, outcome: response.outcome };
    }
    const after = await bff(page, `/api/bff/approvals/document/${FIXTURE_DOCUMENT}/history`);
    const afterEvents = (Array.isArray(after.body) ? after.body : []).flatMap((entry) => entry.history ?? []);
    const afterDecisionEvents = afterEvents.filter((event) => ["document.approved", "document.rejected"].includes(event.action));
    const afterMatching = afterDecisionEvents.filter((event) =>
      event.action === "document.approved" &&
      event.step_id === FIXTURE_STEP &&
      event.actor_id === FIXTURE_USER &&
      event.metadata?.attempt_id === sent?.body?.attempt_id,
    );
    report.duplicate_check = {
      replay_status: replay.status,
      replay_outcome: replay.outcome,
      decision_events_after: afterDecisionEvents.length,
      matching_events_after: afterMatching.length,
      same_event_id: (afterMatching[0]?.id ?? null) === (matching[0]?.id ?? null),
    };
    step("duplicate-check", report.duplicate_check);

    const accepted = Boolean(
      // Counted before the duplicate-check replay below (which is also a POST).
      report.decision.requests === 1 &&
      report.decision.readback.step_decision === "approved" &&
      report.decision.readback.workflow_status === "approved" &&
      report.decision.readback.decision_events === 1 &&
      report.decision.readback.matching_attempt_events === 1 &&
      replay.status === 200 &&
      replay.outcome === "replayed" &&
      report.duplicate_check.decision_events_after === 1 &&
      report.duplicate_check.matching_events_after === 1 &&
      report.duplicate_check.same_event_id === true,
    );
    report.outcome = accepted ? "ONE_DECISION_NO_DUPLICATE_EFFECTS" : "CONTAINED_ACCEPTANCE_NOT_MET";
  }
  await ctx.close();
} catch (error) {
  failed = String(error).slice(0, 400);
  report.error = failed;
}

report.finished_at = new Date().toISOString();
if (!report.outcome) {
  report.outcome = failed ? "BLOCKED" : report.blocked ? "BLOCKED_FIXTURE" : "COMPLETED_WITHOUT_DECIDING";
}
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`);
await browser.close();
console.log(JSON.stringify({ outcome: report.outcome, outFile }));
// The harness is a gate: any verdict that is not the accepted one — a thrown
// error, a blocked or already-decided fixture, a criterion that was not met —
// exits nonzero instead of passing on a printed outcome alone.
process.exitCode = report.outcome === "ONE_DECISION_NO_DUPLICATE_EFFECTS" ? 0 : 1;
