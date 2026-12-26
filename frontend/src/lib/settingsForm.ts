/**
 * Settings — validated organization form, unsaved-change tracking and
 * authoritative save confirmation.
 *
 * A 2xx on a PATCH says the request was accepted; it does not say what is now
 * stored. The form therefore confirms a save by reading the record back and
 * comparing it with what was submitted. Until the readback matches, the screen
 * reports "not confirmed" rather than "saved".
 *
 * Pure module: no requests, no React.
 */

export interface OrganizationDraft {
  /** Legal entity name. */
  name: string;
  /** Reporting currency, ISO 4217 three letters. */
  currency: string;
  /** Country code on the organization record. */
  country: string;
  /** Fiscal year start month, 1–12. */
  fiscalMonth: number;
  /** Optional tax registration id on the organization record (`organization.tax_id`). */
  taxId: string;
  /** Default workspace locale (`settings.default_language`). */
  locale: string;
  /** Workspace time zone (`settings.timezone`). */
  timezone: string;
}

export type OrganizationField = keyof OrganizationDraft;
export type FieldErrors = Partial<Record<OrganizationField, string>>;

const CURRENCY = /^[A-Z]{3}$/;
const LOCALE = /^[A-Za-z]{2}(-[A-Za-z]{2})?$/;

/** Validate the editable fields against the contract's own limits. */
export function validateOrganizationDraft(draft: OrganizationDraft): FieldErrors {
  const errors: FieldErrors = {};
  const name = draft.name.trim();
  if (!name) errors.name = "A legal entity name is required.";
  else if (name.length > 200) errors.name = "The legal entity name is longer than the 200-character limit.";

  if (!CURRENCY.test(draft.currency.trim().toUpperCase())) {
    errors.currency = "Enter a three-letter reporting currency code.";
  }
  if (!draft.country.trim()) errors.country = "Select a country.";

  const month = draft.fiscalMonth;
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    errors.fiscalMonth = "The fiscal year starts in a month between 1 and 12.";
  }

  // Optional on the contract: empty is valid, present values must fit it.
  const taxId = draft.taxId.trim();
  if (taxId.length > 64) errors.taxId = "The tax ID is longer than the 64-character limit.";

  const locale = draft.locale.trim();
  if (locale && !LOCALE.test(locale)) {
    errors.locale = "Use a locale such as en-GB.";
  }

  const timezone = draft.timezone.trim();
  if (!timezone) errors.timezone = "Enter the workspace time zone, for example Europe/London.";
  else if (timezone.length > 64 || /\s/.test(timezone)) {
    errors.timezone = "Use an IANA time zone name without spaces.";
  }
  return errors;
}

export function isValidOrganizationDraft(draft: OrganizationDraft): boolean {
  return Object.keys(validateOrganizationDraft(draft)).length === 0;
}

/** The shape `GET /organization-settings` returns, as far as this form reads it. */
export interface OrganizationSettingsPayload {
  organization?: {
    name?: string | null;
    country?: string | null;
    currency?: string | null;
    tax_id?: string | null;
  } | null;
  settings?: {
    default_currency?: string | null;
    fiscal_year_start_month?: number | null;
    default_language?: string | null;
    timezone?: string | null;
  } | null;
}

/** The saved values as the server reports them; `null` when the payload is unusable. */
export function readOrganizationDraft(payload: unknown): OrganizationDraft | null {
  if (typeof payload !== "object" || payload === null) return null;
  const record = payload as OrganizationSettingsPayload;
  const organization = record.organization;
  const settings = record.settings;
  if (!organization || typeof organization !== "object") return null;

  const name = typeof organization.name === "string" ? organization.name : "";
  const currency =
    (typeof settings?.default_currency === "string" && settings.default_currency) ||
    (typeof organization.currency === "string" && organization.currency) ||
    "";
  const country = typeof organization.country === "string" ? organization.country : "";
  const month = Number(settings?.fiscal_year_start_month);
  return {
    name,
    currency,
    country,
    fiscalMonth: Number.isFinite(month) ? month : 1,
    taxId: typeof organization.tax_id === "string" ? organization.tax_id : "",
    locale: typeof settings?.default_language === "string" ? settings.default_language : "",
    timezone: typeof settings?.timezone === "string" ? settings.timezone : "",
  };
}

/** Normalise a draft for comparison so formatting does not read as a difference. */
function normalise(draft: OrganizationDraft): OrganizationDraft {
  return {
    name: draft.name.trim(),
    currency: draft.currency.trim().toUpperCase(),
    country: draft.country.trim().toUpperCase(),
    fiscalMonth: draft.fiscalMonth,
    taxId: draft.taxId.trim(),
    locale: draft.locale.trim(),
    timezone: draft.timezone.trim(),
  };
}

/** True when the form holds edits the last server read does not carry. */
export function hasUnsavedOrganizationChanges(draft: OrganizationDraft, baseline: OrganizationDraft): boolean {
  const a = normalise(draft);
  const b = normalise(baseline);
  return (
    a.name !== b.name ||
    a.currency !== b.currency ||
    a.country !== b.country ||
    a.fiscalMonth !== b.fiscalMonth ||
    a.taxId !== b.taxId ||
    a.locale !== b.locale ||
    a.timezone !== b.timezone
  );
}

export interface SaveConfirmation {
  /** True only when the readback carries every submitted value. */
  confirmed: boolean;
  /** Fields whose stored value does not match what was submitted. */
  mismatched: OrganizationField[];
  /** True when no usable record came back at all. */
  unreadable: boolean;
}

/**
 * Compare what was submitted with what the record now holds.
 *
 * A missing or unusable readback is not a confirmation — it is reported as
 * unreadable so the screen can say the save could not be confirmed.
 */
export function confirmOrganizationSave(submitted: OrganizationDraft, readback: unknown): SaveConfirmation {
  const stored = readOrganizationDraft(readback);
  if (!stored) return { confirmed: false, mismatched: [], unreadable: true };
  const want = normalise(submitted);
  const got = normalise(stored);
  const mismatched: OrganizationField[] = [];
  if (want.name !== got.name) mismatched.push("name");
  if (want.currency !== got.currency) mismatched.push("currency");
  if (want.country !== got.country) mismatched.push("country");
  if (want.fiscalMonth !== got.fiscalMonth) mismatched.push("fiscalMonth");
  if (want.taxId !== got.taxId) mismatched.push("taxId");
  if (want.locale !== got.locale) mismatched.push("locale");
  if (want.timezone !== got.timezone) mismatched.push("timezone");
  return { confirmed: mismatched.length === 0, mismatched, unreadable: false };
}

/** What the screen may say after a save attempt. */
export type SaveOutcome = "confirmed" | "unconfirmed" | "unreadable";

export function saveOutcome(result: SaveConfirmation): SaveOutcome {
  if (result.confirmed) return "confirmed";
  return result.unreadable ? "unreadable" : "unconfirmed";
}

export const SAVE_OUTCOME_MESSAGE: Record<SaveOutcome, string> = {
  confirmed: "Organization settings saved.",
  unconfirmed:
    "The save was accepted, but the stored record does not match what was submitted. Reload and check the values.",
  unreadable: "The save was accepted, but the record could not be read back. Reload to confirm the stored values.",
};
