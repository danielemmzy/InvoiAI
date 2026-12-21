import assert from "node:assert/strict";
import test from "node:test";

import { resolveSettingsSection, STITCH_SETTINGS_SECTIONS } from "./settingsSections.ts";

test("a missing or blank section lands on the organization frame", () => {
  assert.deepEqual(resolveSettingsSection(null), { kind: "stitch", section: "general" });
  assert.deepEqual(resolveSettingsSection(undefined), { kind: "stitch", section: "general" });
  assert.deepEqual(resolveSettingsSection(""), { kind: "stitch", section: "general" });
  assert.deepEqual(resolveSettingsSection("   "), { kind: "stitch", section: "general" });
});

test("every frame-backed section resolves to itself", () => {
  for (const section of STITCH_SETTINGS_SECTIONS) {
    assert.deepEqual(resolveSettingsSection(section), { kind: "stitch", section });
  }
});

test("the hub and the chart of accounts both link `?section=general`", () => {
  assert.deepEqual(resolveSettingsSection("general"), { kind: "stitch", section: "general" });
  assert.deepEqual(resolveSettingsSection("account"), { kind: "stitch", section: "account" });
});

test("the frame's own wording `?section=organization` is an alias of general", () => {
  assert.deepEqual(resolveSettingsSection("organization"), { kind: "stitch", section: "general" });
});

test("case and surrounding whitespace do not change the target", () => {
  assert.deepEqual(resolveSettingsSection(" TEAM "), { kind: "stitch", section: "team" });
  assert.deepEqual(resolveSettingsSection("Account"), { kind: "stitch", section: "account" });
});

test("sections without an approved frame are handed to the comprehensive editor", () => {
  for (const section of ["notifications", "security", "audit", "branding", "enterprise", "matching"]) {
    assert.deepEqual(resolveSettingsSection(section), { kind: "legacy", section });
  }
});

test("an unknown id is forwarded, never silently rendered as another section", () => {
  assert.deepEqual(resolveSettingsSection("does-not-exist"), { kind: "legacy", section: "does-not-exist" });
});
