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
import { Icon } from "@/components/stitch/payments/payment-ui";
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
const HINT = "text-body-sm font-body-sm text-text-secondary";
const BUTTON_PRIMARY =
  "min-h-[44px] px-5 bg-primary-container hover:bg-primary text-on-primary rounded-lg text-label-md font-label-md font-medium transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-primary-container focus:ring-offset-1 disabled:opacity-50 disabled:cursor-not-allowed";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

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
};

export default function SettingsOrgStitch() {
  const workspaceId = useAppStore((state) => state.activeWorkspace?.id);
  const queryClient = useQueryClient();
  const copyTimer = useRef<number | null>(null);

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
  const [copied, setCopied] = useState(false);

  const draft: Draft | null = useMemo(() => {
    if (!query.data) return null;
    return {
      name: query.data.organization.name ?? "",
      currency: query.data.settings.default_currency ?? query.data.organization.currency ?? "USD",
      country: query.data.organization.country ?? "US",
      fiscalMonth: query.data.settings.fiscal_year_start_month ?? 1,
      ...edits,
    };
  }, [query.data, edits]);

  useEffect(() => () => {
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
  }, []);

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

  const copyId = async () => {
    const id = query.data?.organization.id;
    if (!id) return;
    try {
      await navigator.clipboard.writeText(id);
      setCopied(true);
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 2200);
    } catch {
      toast.error("Your browser blocked clipboard access. Copy the workspace ID manually.");
    }
  };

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
        organization: { name: submitted.name.trim(), country: submitted.country },
        settings: { default_currency: submitted.currency, fiscal_year_start_month: submitted.fiscalMonth },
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
                <form
                  id="set04-form"
                  className="bg-surface-white border border-border-subtle rounded-xl shadow-sm overflow-hidden"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void save();
                  }}
                >
                  <div className="px-6 py-5 border-b border-border-subtle flex items-center justify-between gap-4">
                    <div>
                      <h2 className="text-title-md font-title-md text-on-surface">Organization Settings</h2>
                      <p className={`mt-0.5 ${HINT}`}>
                        Core legal and financial configuration used across all AP ledgers and tax filings.
                      </p>
                    </div>
                  </div>

                  <div className="p-6 flex flex-col gap-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      <div className="flex flex-col gap-1">
                        <label className={FIELD_LABEL} htmlFor="legal-entity-name">
                          Legal Entity Name
                        </label>
                        <input
                          id="legal-entity-name"
                          type="text"
                          className={INPUT}
                          value={draft.name}
                          onChange={(event) => {
                            setField("name", event.target.value);
                            if (nameError) setNameError(null);
                          }}
                          aria-invalid={Boolean(nameError)}
                          aria-describedby={nameError ? "legal-entity-error" : "legal-entity-hint"}
                          disabled={!canUpdate}
                          required
                        />
                        {nameError ? (
                          <span id="legal-entity-error" role="alert" className="text-body-sm font-body-sm text-error-text">
                            {nameError}
                          </span>
                        ) : (
                          <span id="legal-entity-hint" className={HINT}>
                            Appears on remittance advices and 1099/VAT exports.
                          </span>
                        )}
                      </div>

                      <div className="flex flex-col gap-1">
                        <span className={FIELD_LABEL}>Workspace ID</span>
                        <div className="relative flex items-center">
                          <input
                            readOnly
                            aria-label="Workspace ID"
                            className="w-full h-11 pl-3.5 pr-12 bg-page-bg border border-border-subtle rounded-lg text-body-md font-body-md text-text-secondary tabular-nums cursor-default focus:outline-none"
                            value={query.data?.organization.id ?? ""}
                          />
                          <button
                            type="button"
                            onClick={() => void copyId()}
                            aria-label="Copy Workspace ID"
                            className="absolute right-0 w-11 h-11 flex items-center justify-center text-text-secondary hover:text-primary-container rounded-r-lg focus:outline-none focus:ring-2 focus:ring-primary-container"
                          >
                            <Icon name={copied ? "check" : "content_copy"} className="text-[18px]" />
                          </button>
                        </div>
                        <span
                          id="copy-feedback"
                          role="status"
                          className={`text-body-sm font-body-sm ${copied ? "text-success-text" : "text-text-secondary"}`}
                        >
                          {copied
                            ? "Workspace ID copied to clipboard."
                            : "Unique identifier for ERP & API integrations."}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      <div className="flex flex-col gap-1">
                        <label className={FIELD_LABEL} htmlFor="reporting-currency">
                          Default Reporting Currency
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
                        <label className={FIELD_LABEL} htmlFor="fiscal-year-start">
                          Fiscal Year Start
                        </label>
                        <select
                          id="fiscal-year-start"
                          className={SELECT}
                          value={draft.fiscalMonth}
                          onChange={(event) => setField("fiscalMonth", Number(event.target.value))}
                          disabled={!canUpdate}
                        >
                          {MONTHS.map((month, index) => (
                            <option key={month} value={index + 1}>
                              {month}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="border-t border-border-subtle" />

                    <div className="flex flex-col gap-4">
                      <div>
                        <h3 className="text-title-sm font-title-sm text-on-surface">Primary Business Address</h3>
                        <p className={`mt-0.5 ${HINT}`}>
                          Registered headquarters for tax jurisdiction and vendor correspondence.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <SectionNotice tone="neutral">
                        Street, city, state and postal code are not part of the customer organization
                        record yet, so they are not editable here. Country is the address field the AP
                        contract actually stores.
                      </SectionNotice>
                    </div>
                  </div>

                  <div className="px-6 py-4 bg-page-bg border-t border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-body-sm font-body-sm text-text-secondary">
                      <Icon name={saveError ? "error" : savedAt ? "check_circle" : "info"} className="text-[16px]" />
                      <span role="status">
                        {saveError
                          ? saveError
                          : savedAt
                            ? `Saved at ${savedAt}.`
                            : canUpdate
                              ? "Changes apply to every AP ledger in this workspace."
                              : "Read-only: your role cannot change organization settings."}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 sm:justify-end">
                      <Link
                        href="/dashboard/settings/organization/advanced"
                        className="text-body-sm font-body-sm text-text-secondary hover:text-on-surface rounded focus:outline-none focus:ring-2 focus:ring-primary-container"
                      >
                        All workspace settings
                      </Link>
                      <button type="submit" className={BUTTON_PRIMARY} disabled={!canUpdate || saving}>
                        {saving ? "Saving…" : "Save Organization Settings"}
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </section>
        </div>
      </div>
    </div>
  );
}
