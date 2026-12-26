"use client";

/**
 * General Settings → Organization — `/dashboard/settings/organization?section=general`
 *
 * Composition transcribed from the approved Stitch frame
 * `952487937cfb4903a14597545b35d3bc` ("General Settings: Organization"): page
 * header, left settings sub-navigation, and one organization settings card with
 * a header, a two-column field grid, an address block and a footer carrying the
 * save action.
 *
 * Data honesty:
 *   - Every editable control is bound to a field of the real
 *     `GET/PATCH /organization-settings` contract: `organization.name`,
 *     `organization.country`, `settings.default_currency` and
 *     `settings.fiscal_year_start_month`.
 *   - The frame's "VERIFIED ENTITY" chip and its "Last updated 14 days ago by
 *     Sarah Jenkins" footer line have no customer contract, so the chip is not
 *     drawn and the footer reports the real save state.
 *   - The frame's street / city / state / postal inputs have no contract on the
 *     organization record; that part of the block is called out as unavailable
 *     instead of accepting typing that could never be stored.
 *   - Writing requires the `settings:update` permission the contract returns;
 *     without it the form is read-only.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { settingsApi } from "@/api/settings";
import { getErrorMessage } from "@/api/client";
import { useAppStore } from "@/store/useAppStore";
import { SectionNotice } from "@/components/stitch/settings/APRulesPanels";
import { MobileActionBar } from "@/components/stitch/MobileChrome";
import SettingsAccessGate from "@/components/stitch/settings/SettingsAccessGate";

import {
  SAVE_OUTCOME_MESSAGE,
  confirmOrganizationSave,
  saveOutcome,
  validateOrganizationDraft,
} from "@/lib/settingsForm";
import "@/app/stitch-features.css";

const FIELD_LABEL = "text-title-sm font-title-sm text-on-surface";
const INPUT =
  "h-11 px-3.5 bg-surface-white border border-border-strong rounded-lg text-body-md font-body-md text-on-surface focus:outline-none focus:border-primary-container focus:ring-2 focus:ring-primary-container/20 transition-all disabled:bg-page-bg disabled:text-text-secondary disabled:cursor-not-allowed";
const SELECT = INPUT;
const BUTTON_PRIMARY =
  "min-h-[44px] px-5 bg-primary-container hover:bg-primary text-on-primary rounded-lg text-label-md font-label-md font-medium transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-primary-container focus:ring-offset-1 disabled:opacity-50 disabled:cursor-not-allowed";


/** Currencies the reference offers, plus anything the workspace actually reports. */
const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD"];

const COUNTRIES: { code: string; label: string }[] = [
  { code: "US", label: "United States" },
  { code: "CA", label: "Canada" },
  { code: "GB", label: "United Kingdom" },
  { code: "DE", label: "Germany" },
];

type Draft = {
  name: string;
  currency: string;
  country: string;
  fiscalMonth: number;
  taxId: string;
  locale: string;
  timezone: string;
};

export default function SettingsOrgStitch() {
  const workspaceId = useAppStore((state) => state.activeWorkspace?.id);
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["organization-settings", workspaceId],
    queryFn: settingsApi.get,
    enabled: Boolean(workspaceId),
    staleTime: 60_000,
    retry: false,
  });

  /* Unsaved field edits, layered over the last server read and keyed by
     workspace: an edit typed in one workspace is never offered to another.
     Keeping edits as an overlay means the form never needs an effect to copy
     server state. */
  const editsKey = workspaceId ?? "none";
  const [editsByWorkspace, setEditsByWorkspace] = useState<Record<string, Partial<Draft>>>({});
  const edits = editsByWorkspace[editsKey] ?? {};
  const setEdits = (next: Partial<Draft> | ((current: Partial<Draft>) => Partial<Draft>)) =>
    setEditsByWorkspace((all) => ({
      ...all,
      [editsKey]: typeof next === "function" ? next(all[editsKey] ?? {}) : next,
    }));
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  const draft: Draft | null = useMemo(() => {
    if (!query.data) return null;
    return {
      name: query.data.organization.name ?? "",
      currency: query.data.settings.default_currency ?? query.data.organization.currency ?? "USD",
      country: query.data.organization.country ?? "US",
      fiscalMonth: query.data.settings.fiscal_year_start_month ?? 1,
      taxId: query.data.organization.tax_id ?? "",
      locale: query.data.settings.default_language ?? "",
      timezone: query.data.settings.timezone ?? "",
      ...edits,
    };
  }, [query.data, edits]);

  /* The workspace a save belongs to is captured when it starts; a response
     that returns after the workspace changed is dropped. */
  const workspaceRef = useRef<string | undefined>(workspaceId);
  useEffect(() => {
    workspaceRef.current = workspaceId;
  }, [workspaceId]);

  const canUpdate = useMemo(
    () => Boolean(query.data?.permissions.includes("settings:update")),
    [query.data],
  );

  const status = (query.error as { response?: { status?: number } } | null)?.response?.status;
  const denied = status === 403;

  const setField = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setEdits((current) => ({ ...current, [key]: value }));

  const save = async () => {
    if (!draft) return;
    const errors = validateOrganizationDraft(draft);
    setNameError(errors.name ?? null);
    if (Object.keys(errors).length > 0) {
      const first = Object.values(errors)[0];
      if (first) toast.error(first);
      return;
    }
    setSaving(true);
    setSaveError(null);
    const forWorkspace = workspaceRef.current;
    const submitted = draft;
    try {
      await settingsApi.update({
        organization: {
          name: submitted.name.trim(),
          country: submitted.country,
          tax_id: submitted.taxId.trim() || null,
        },
        settings: {
          default_currency: submitted.currency,
          fiscal_year_start_month: submitted.fiscalMonth,
          default_language: submitted.locale.trim(),
          timezone: submitted.timezone.trim(),
        },
      });
      // A response that lands after the workspace changed is not this
      // workspace's answer: drop it instead of clearing or announcing the
      // new workspace's draft.
      if (workspaceRef.current !== forWorkspace) return;
      // A 2xx only says the request was accepted. Confirm from the stored
      // record before announcing a save.
      await queryClient.refetchQueries({ queryKey: ["organization-settings", forWorkspace] });
      if (workspaceRef.current !== forWorkspace) return;
      const stored = queryClient.getQueryData(["organization-settings", forWorkspace]);
      const outcome = saveOutcome(confirmOrganizationSave(submitted, stored));
      if (outcome === "confirmed") {
        setEdits({});
        setSavedAt(new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }));
        toast.success(SAVE_OUTCOME_MESSAGE.confirmed);
      } else {
        setSaveError(SAVE_OUTCOME_MESSAGE[outcome]);
        toast.error(SAVE_OUTCOME_MESSAGE[outcome]);
      }
      await queryClient.invalidateQueries({ queryKey: ["ap-summary"] });
    } catch (error) {
      if (workspaceRef.current === forWorkspace) {
        setSaveError(getErrorMessage(error, "Could not save organization settings."));
      }
    } finally {
      if (workspaceRef.current === forWorkspace) setSaving(false);
    }
  };

  const currencyOptions = useMemo(() => {
    const current = draft?.currency;
    return current && !CURRENCIES.includes(current) ? [...CURRENCIES, current] : CURRENCIES;
  }, [draft?.currency]);

  const countryOptions = useMemo(() => {
    const current = draft?.country;
    return current && !COUNTRIES.some((option) => option.code === current)
      ? [...COUNTRIES, { code: current, label: current }]
      : COUNTRIES;
  }, [draft?.country]);

  return (
    <div className="sf-frame">
      {/* Approved SET-04 mobile contextual action bar: save + More. */}
      <MobileActionBar
        primary={{
          label: "Save company settings",
          onClick: () => {
            const form = document.getElementById("set04-form") as HTMLFormElement | null;
            form?.requestSubmit();
          },
        }}
      />
      <div className="w-full bg-page-bg min-h-screen">
        <div className="p-6 max-w-7xl w-full mx-auto">
          {/* Approved SET-04 composition: the title block owns the canvas and
              the rail already carries the Settings destinations, so there is no
              second settings sub-navigation and no second breadcrumb row. */}
          <header className="mb-6">
            <h1 className="text-headline-lg font-headline-lg text-on-surface tracking-tight">Company details</h1>
            <p className="mt-1 text-body-md font-body-md text-text-secondary">
              Complete the details, then review your changes.
            </p>
          </header>

          <section className="min-w-0 flex flex-col gap-6">
              {query.isLoading ? (
                <div className="bg-surface-white border border-border-subtle rounded-xl p-6 shadow-sm flex flex-col gap-4">
                  <div className="h-6 w-56 rounded bg-surface-container-low" aria-hidden="true" />
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {[0, 1, 2, 3].map((key) => (
                      <div key={key} className="flex flex-col gap-2">
                        <div className="h-4 w-32 rounded bg-surface-container-low" aria-hidden="true" />
                        <div className="h-11 rounded-lg bg-surface-container-low" aria-hidden="true" />
                      </div>
                    ))}
                  </div>
                  <span className="sr-only" role="status">Loading organization settings…</span>
                </div>
              ) : denied ? (
                /* Approved frame `880952b2…`: the restricted state owns the canvas. */
                <SettingsAccessGate permission="settings:update" scope="organization settings" />
              ) : query.isError || !draft ? (
                <>
                  <SectionNotice tone="error">
                    {getErrorMessage(query.error, "Organization settings could not be loaded.")}
                  </SectionNotice>
                  <div>
                    <button type="button" onClick={() => void query.refetch()} className={BUTTON_PRIMARY}>
                      Try again
                    </button>
                  </div>
                </>
              ) : (
                /* Approved SET-04 composition: the eight labelled fields sit
                    directly on the canvas in two columns, in the board's own
                    order, and the footer bar carries the three actions. No
                    card, no section headings, no second navigation. */
                <form
                  id="set04-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void save();
                  }}
                >
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
                    <div className="flex flex-col gap-1">
                      <label className={FIELD_LABEL} htmlFor="legal-company-name">
                        Legal company name
                      </label>
                      <input
                        id="legal-company-name"
                        type="text"
                        className={INPUT}
                        value={draft.name}
                        onChange={(event) => {
                          setField("name", event.target.value);
                          if (nameError) setNameError(null);
                        }}
                        aria-invalid={Boolean(nameError)}
                        aria-describedby={nameError ? "legal-entity-error" : undefined}
                        disabled={!canUpdate}
                        required
                      />
                      {nameError ? (
                        <span id="legal-entity-error" role="alert" className="text-body-sm font-body-sm text-error-text">
                          {nameError}
                        </span>
                      ) : null}
                    </div>

                    {/* Company type and Registration number are not fields the
                        workspace contract stores. The board's labels stay in
                        place and the control states the absence instead of
                        accepting typing that could never be saved. */}
                    <div className="flex flex-col gap-1">
                      <label className={FIELD_LABEL} htmlFor="company-type">
                        Company type
                      </label>
                      <select
                        id="company-type"
                        className={SELECT}
                        value=""
                        disabled
                        aria-describedby="company-type-hint"
                      >
                        <option value="">Not recorded in this workspace</option>
                      </select>
                      <span id="company-type-hint" className="sr-only">
                        The workspace contract has no company type field.
                      </span>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label className={FIELD_LABEL} htmlFor="address-country">
                        Country
                      </label>
                      <select
                        id="address-country"
                        className={SELECT}
                        value={draft.country}
                        onChange={(event) => setField("country", event.target.value)}
                        disabled={!canUpdate}
                      >
                        {countryOptions.map((option) => (
                          <option key={option.code} value={option.code}>
                            {option.code}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label className={FIELD_LABEL} htmlFor="reporting-currency">
                        Base currency
                      </label>
                      <select
                        id="reporting-currency"
                        className={SELECT}
                        value={draft.currency}
                        onChange={(event) => setField("currency", event.target.value)}
                        disabled={!canUpdate}
                      >
                        {currencyOptions.map((code) => (
                          <option key={code} value={code}>
                            {code}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label className={FIELD_LABEL} htmlFor="tax-id">
                        Tax ID
                      </label>
                      <input
                        id="tax-id"
                        type="text"
                        className={INPUT}
                        placeholder="Optional"
                        value={draft.taxId}
                        onChange={(event) => setField("taxId", event.target.value)}
                        disabled={!canUpdate}
                      />
                    </div>

                    <div className="flex flex-col gap-1">
                      <label className={FIELD_LABEL} htmlFor="registration-number">
                        Registration number
                      </label>
                      <input
                        id="registration-number"
                        type="text"
                        className={INPUT}
                        placeholder="Optional"
                        value=""
                        disabled
                        aria-describedby="registration-number-hint"
                      />
                      <span id="registration-number-hint" className="sr-only">
                        The workspace contract has no registration number field.
                      </span>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label className={FIELD_LABEL} htmlFor="locale">
                        Locale
                      </label>
                      <input
                        id="locale"
                        type="text"
                        className={INPUT}
                        placeholder="en-GB"
                        value={draft.locale}
                        onChange={(event) => setField("locale", event.target.value)}
                        disabled={!canUpdate}
                      />
                    </div>

                    <div className="flex flex-col gap-1">
                      <label className={FIELD_LABEL} htmlFor="time-zone">
                        Time zone
                      </label>
                      <input
                        id="time-zone"
                        type="text"
                        className={INPUT}
                        placeholder="Europe/London"
                        value={draft.timezone}
                        onChange={(event) => setField("timezone", event.target.value)}
                        disabled={!canUpdate}
                        required
                      />
                    </div>
                  </div>

                  <div className="mt-6 flex flex-col sm:flex-row sm:items-center sm:justify-end gap-3 rounded-xl border border-border-subtle bg-surface-white px-5 py-4">
                    <span
                      role="status"
                      className={
                        saveError
                          ? "sm:mr-auto text-body-sm font-body-sm text-error-text"
                          : "sr-only"
                      }
                    >
                      {saveError
                        ? saveError
                        : savedAt
                          ? `Saved at ${savedAt}.`
                          : canUpdate
                            ? "Changes apply to every AP ledger in this workspace."
                            : "Read-only: your role cannot change organization settings."}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setEdits({});
                        setSaveError(null);
                        setNameError(null);
                      }}
                      className="text-body-sm font-body-sm font-medium text-primary hover:text-primary-container rounded focus:outline-none focus:ring-2 focus:ring-primary-container self-start sm:self-auto"
                    >
                      Cancel
                    </button>
                    <Link
                      href="/dashboard/settings"
                      className="min-h-[44px] inline-flex items-center justify-center px-4 border border-border-strong rounded-lg text-body-sm font-body-sm text-on-surface hover:bg-page-bg transition-colors focus:outline-none focus:ring-2 focus:ring-primary-container"
                    >
                      Manage companies
                    </Link>
                    <button type="submit" className={BUTTON_PRIMARY} disabled={!canUpdate || saving}>
                      {saving ? "Saving\u2026" : "Save company settings"}
                    </button>
                  </div>
                </form>
              )}
            </section>
        </div>
      </div>
    </div>
  );
}
