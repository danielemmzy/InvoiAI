import { test } from "node:test";
import assert from "node:assert/strict";

import {
  SAVE_OUTCOME_MESSAGE,
  confirmOrganizationSave,
  hasUnsavedOrganizationChanges,
  isValidOrganizationDraft,
  readOrganizationDraft,
  saveOutcome,
  validateOrganizationDraft,
  type OrganizationDraft,
} from "./settingsForm.ts";

const draft: OrganizationDraft = {
  name: "Northwind Ltd",
  currency: "GBP",
  country: "GB",
  fiscalMonth: 4,
  taxId: "GB123456789",
  locale: "en-GB",
  timezone: "Europe/London",
};

const payload = (over: Partial<OrganizationDraft> = {}) => ({
  organization: {
    name: over.name ?? "Northwind Ltd",
    country: over.country ?? "GB",
    currency: over.currency ?? "GBP",
    tax_id: over.taxId ?? "GB123456789",
  },
  settings: {
    default_currency: over.currency ?? "GBP",
    fiscal_year_start_month: over.fiscalMonth ?? 4,
    default_language: over.locale ?? "en-GB",
    timezone: over.timezone ?? "Europe/London",
  },
});

test("a complete draft passes validation", () => {
  assert.equal(isValidOrganizationDraft(draft), true);
  assert.deepEqual(validateOrganizationDraft(draft), {});
});

test("validation names each invalid field against the contract limits", () => {
  assert.ok(validateOrganizationDraft({ ...draft, name: "   " }).name);
  assert.ok(validateOrganizationDraft({ ...draft, name: "x".repeat(201) }).name);
  assert.ok(validateOrganizationDraft({ ...draft, currency: "POUND" }).currency);
  assert.ok(validateOrganizationDraft({ ...draft, currency: "" }).currency);
  assert.ok(validateOrganizationDraft({ ...draft, country: "" }).country);
  assert.ok(validateOrganizationDraft({ ...draft, fiscalMonth: 0 }).fiscalMonth);
  assert.ok(validateOrganizationDraft({ ...draft, fiscalMonth: 13 }).fiscalMonth);
  assert.ok(validateOrganizationDraft({ ...draft, fiscalMonth: 1.5 }).fiscalMonth);
});

test("an empty draft is never saved and reports every missing field", () => {
  const errors = validateOrganizationDraft({
    name: "",
    currency: "",
    country: "",
    fiscalMonth: 1,
    taxId: "",
    locale: "",
    timezone: "",
  });
  assert.deepEqual(Object.keys(errors).sort(), ["country", "currency", "name", "timezone"]);
  assert.equal(errors.fiscalMonth, undefined, "month 1 is valid");
});

test("the server record is read without inventing missing values", () => {
  const read = readOrganizationDraft(payload());
  assert.deepEqual(read, draft);

  // A record with no currency and no settings does not default to USD.
  const bare = readOrganizationDraft({ organization: { name: "Bare" } });
  assert.deepEqual(bare, {
    name: "Bare",
    currency: "",
    country: "",
    fiscalMonth: 1,
    taxId: "",
    locale: "",
    timezone: "",
  });

  assert.equal(readOrganizationDraft(null), null);
  assert.equal(readOrganizationDraft({}), null);
  assert.equal(readOrganizationDraft("nope"), null);
});

test("unsaved-change tracking ignores formatting noise", () => {
  assert.equal(hasUnsavedOrganizationChanges(draft, { ...draft }), false);
  assert.equal(hasUnsavedOrganizationChanges({ ...draft, name: "  Northwind Ltd  " }, draft), false);
  assert.equal(hasUnsavedOrganizationChanges({ ...draft, currency: "gbp" }, draft), false);
  assert.equal(hasUnsavedOrganizationChanges({ ...draft, name: "Northwind PLC" }, draft), true);
  assert.equal(hasUnsavedOrganizationChanges({ ...draft, fiscalMonth: 1 }, draft), true);
  assert.equal(hasUnsavedOrganizationChanges({ ...draft, locale: " en-GB " }, draft), false);
  assert.equal(hasUnsavedOrganizationChanges({ ...draft, timezone: "Europe/Paris" }, draft), true);
});

test("a save is confirmed only when the readback carries the submitted values", () => {
  const result = confirmOrganizationSave(draft, payload());
  assert.equal(result.confirmed, true);
  assert.deepEqual(result.mismatched, []);
  assert.equal(saveOutcome(result), "confirmed");
  assert.equal(SAVE_OUTCOME_MESSAGE.confirmed, "Organization settings saved.");
});

test("a readback that differs is unconfirmed and names the fields", () => {
  const result = confirmOrganizationSave(draft, {
    organization: { name: "Northwind Ltd", country: "GB", tax_id: "GB123456789" },
    settings: {
      default_currency: "USD",
      fiscal_year_start_month: 4,
      default_language: "en-GB",
      timezone: "Europe/London",
    },
  });
  assert.equal(result.confirmed, false);
  assert.deepEqual(result.mismatched, ["currency"]);
  assert.equal(saveOutcome(result), "unconfirmed");
  assert.match(SAVE_OUTCOME_MESSAGE.unconfirmed, /does not match/i);
});

test("a save with no readable record back is never announced as saved", () => {
  const result = confirmOrganizationSave(draft, null);
  assert.equal(result.confirmed, false);
  assert.equal(result.unreadable, true);
  assert.equal(saveOutcome(result), "unreadable");
  assert.match(SAVE_OUTCOME_MESSAGE.unreadable, /could not be read back/i);
});

test("formatting differences in the readback still confirm", () => {
  const result = confirmOrganizationSave(draft, {
    organization: { name: "Northwind Ltd ", country: "gb", currency: "gbp", tax_id: " GB123456789 " },
    settings: {
      default_currency: "GBP",
      fiscal_year_start_month: 4,
      default_language: "en-GB ",
      timezone: "Europe/London",
    },
  });
  assert.equal(result.confirmed, true);
});
