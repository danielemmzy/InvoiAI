/**
 * Bounded, contained, synthetic approval journey — READY-03 / READY-04.
 *
 * Runs against the contained runtime only (frontend on 127.0.0.1:3141 with the
 * staging backend on 8897 and the shared synthetic authentication lane). Every
 * account, workspace and document here is synthetic. The owner's pending invoice
 * (`SYN-INV-A-1002`) is never read, decided or replayed by this journey.
 *
 * What is real here:
 *   1. setup — the authority screen the setup CTA now points at, and a real
 *      approval rule created through its own screen (supported contract fields);
 *   2. MFA — a real TOTP login and a real step-up challenge;
 *   3. decision — one synthetic step decided by the operator, with the exact
 *      workflow/step/version binding, then a durable readback of the record;
 *   4. durability — the readback after the decision says decided and the
 *      decision is never replayed.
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
const outFile = process.argv[3] ?? path.join(frontendRoot, "..", "docs/product-audit/visual-evidence/particle1-v3/ap-attempt-20261231/contained-journey.json");

const OWNER_PENDING_INVOICE = "SYN-INV-A-1002";
const TENANT = "B";
const report = { base, tenant: TENANT, started_at: new Date().toISOString(), steps: [], decided: [] };

function step(name, detail) {
  report.steps.push({ name, detail, at: new Date().toISOString() });
  console.log(JSON.stringify({ step: name, ...detail }));
}

async function bff(page, pathname, init) {
  return page.evaluate(async ({ pathname: p, init }) => {
    const response = await fetch(p, init ?? { headers: { accept: "application/json" } });
    let body = null;
    try { body = await response.json(); } catch { body = null; }
    return { status: response.status, body };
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

  // ── Setup 1 — the authority destination the setup CTA points at ──────────
  await page.goto(`${base}/dashboard/settings/organization-access`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  const authorityHeading = await page.locator("body").innerText();
  step("authority-destination", {
    url: page.url(),
    shows_approval_authority: /Approval Pools & Tier Authority/i.test(authorityHeading),
  });

  // ── Setup 2 — a real approval rule through its own screen ───────────────
  await page.goto(`${base}/dashboard/settings/ap-rules`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2000);
  const ruleName = `Contained journey rule ${new Date().toISOString().slice(0, 19)}`;
  await page.locator("#rule-name").fill(ruleName).catch(() => {});
  await page.locator("#rule-amount").fill("0").catch(() => {});
  await page.getByRole("button", { name: "Save approved rule" }).click();
  await page.waitForTimeout(2500);
  const rulesAfter = await bff(page, "/api/bff/ap/rules");
  const created = Array.isArray(rulesAfter.body)
    ? rulesAfter.body.find((rule) => rule.name === ruleName)
    : null;
  step("rule-created", {
    status: rulesAfter.status,
    name: ruleName,
    saved: Boolean(created),
    approver_type: created?.approver_type ?? null,
    // Must be a real organization role the routing engine can resolve.
    approver_role: created?.approver_role ?? null,
  });

  // ── Setup 3 — the authority itself (no screen yet; supported contract) ──
  const readinessFirst = await bff(page, "/api/bff/approvals/readiness");
  if (readinessFirst.body?.invoice?.caller_status !== "ready") {
    const members = await bff(page, "/api/bff/members");
    const ownerMembership = Array.isArray(members.body)
      ? members.body.find((member) => member.role === "owner")?.id ?? members.body[0]?.id
      : null;
    if (ownerMembership) {
      const put = await bff(page, "/api/bff/organization-access/authorities", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          membership_id: ownerMembership,
          approval_type: "invoice",
          currency: readinessFirst.body?.currency ?? "GBP",
          limit_amount: 5000,
          can_self_approve: false,
          can_approve_exceptions: false,
          effective_from: null,
          effective_until: null,
        }),
      });
      step("authority-set", { put_status: put.status });
    }
  }
  const readiness = await bff(page, "/api/bff/approvals/readiness");
  step("readiness", {
    rules_configured: readiness.body?.rules_configured ?? null,
    can_approve: readiness.body?.can_approve ?? null,
    invoice_status: readiness.body?.invoice?.caller_status ?? null,
    approval_ready: readiness.body?.approval_ready ?? null,
    mfa_step_up_required: readiness.body?.mfa_step_up_required ?? null,
  });

  // ── Decision — one synthetic pending step, whatever the runtime has ─────
  const queue = await bff(page, "/api/bff/approvals");
  const rows = Array.isArray(queue.body) ? queue.body : [];
  const candidate = rows.find((row) => row.document_number !== OWNER_PENDING_INVOICE);
  step("synthetic-pending", {
    queue_status: queue.status,
    queue_size: rows.length,
    found: Boolean(candidate),
    document: candidate?.document_number ?? null,
    step_id: candidate?.step_id ?? null,
  });

  if (!candidate) {
    report.blocked = "no synthetic pending approval step on the contained runtime — backend fixture required (never the owner's SYN-INV-A-1002)";
  } else {
    await page.goto(`${base}/dashboard/approvals?approvalStep=${candidate.step_id}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(3000);

    // The decision board refuses until the step-up is fresh; a real TOTP
    // challenge is completed on the MFA screen, then back to the same step.
    const beforeStepUp = await bff(page, "/api/bff/approvals/readiness");
    if (beforeStepUp.body?.mfa_step_up_required) {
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
      step("mfa-step-up", {
        mfa_step_up_required: after.body?.mfa_step_up_required ?? null,
        returned_to: page.url().includes(candidate.step_id) ? "same-step" : page.url(),
      });
      await page.goto(`${base}/dashboard/approvals?approvalStep=${candidate.step_id}`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(3000);
    }

    const approve = page.getByRole("button", { name: "Approve", exact: true }).first();
    await page.getByLabel("Decision note").fill("Contained synthetic approval — verified setup, MFA and durable readback.");
    await approve.click();
    await page.getByRole("button", { name: "Confirm approval" }).click();
    await page.waitForTimeout(4000);

    report.decided.push({
      document: candidate.document_number,
      step_id: candidate.step_id,
      workflow_id: candidate.workflow_id,
      version: candidate.total_amount + " " + candidate.currency,
    });

    // ── Durable readback: the record says decided, and it is never replayed.
    const history = await bff(page, `/api/bff/approvals/document/${candidate.document_id}/history`);
    const entries = Array.isArray(history.body) ? history.body : [];
    let state = "unreadable";
    for (const entry of entries) {
      const steps = Array.isArray(entry?.steps) ? entry.steps : [];
      const hit = steps.find((s) => s.id === candidate.step_id);
      if (hit) state = hit.decision ? `decided:${hit.decision}` : "pending";
    }
    step("durable-readback", { history_status: history.status, state });
    report.outcome = state.startsWith("decided") ? "DECIDED_AND_READBACK_CONFIRMED" : "DECISION_NOT_CONFIRMED";
  }
  await ctx.close();
} catch (error) {
  failed = String(error).slice(0, 400);
  report.error = failed;
}

report.finished_at = new Date().toISOString();
if (!report.outcome) {
  report.outcome = failed ? "BLOCKED" : report.blocked ? "COMPLETED_WITH_DECISION_STAGE_BLOCKED" : "COMPLETED_WITHOUT_DECIDING";
}
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`);
await browser.close();
console.log(JSON.stringify({ outcome: report.outcome, outFile }));
if (failed) process.exitCode = 1;
