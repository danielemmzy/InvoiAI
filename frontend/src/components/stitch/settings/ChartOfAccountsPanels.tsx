"use client";

/**
 * Presentational pieces for the Chart of Accounts settings screen.
 *
 * Composition source: approved Stitch frame `291d30c7ec0d40c1b99ea7fa32ef895a`
 * ("General Settings: Chart of Accounts"). Every number rendered here comes from
 * the chart-of-accounts contract — nothing is drawn from the prototype's sample
 * volumes, connection timestamps or coverage percentages.
 */

import { useEffect, useRef } from "react";
import type { ChartOfAccount } from "@/api/ap";
import { Icon } from "@/components/stitch/payments/payment-ui";

export const ACCOUNT_TYPES = ["expense", "asset", "liability", "equity", "revenue"] as const;

export type AccountDraft = {
  id?: string;
  account_code: string;
  account_name: string;
  account_type: (typeof ACCOUNT_TYPES)[number];
  account_subtype: string;
  is_postable: boolean;
  is_active: boolean;
};

export const emptyAccountDraft: AccountDraft = {
  account_code: "",
  account_name: "",
  account_type: "expense",
  account_subtype: "",
  is_postable: true,
  is_active: true,
};

export function draftFromAccount(account: ChartOfAccount): AccountDraft {
  const type = (ACCOUNT_TYPES as readonly string[]).includes(account.account_type ?? "")
    ? (account.account_type as AccountDraft["account_type"])
    : "expense";
  return {
    id: account.id,
    account_code: account.account_code,
    account_name: account.account_name,
    account_type: type,
    account_subtype: account.account_subtype ?? "",
    is_postable: account.is_postable,
    is_active: account.is_active,
  };
}

const LABEL = "text-label-sm font-label-sm text-text-secondary uppercase";
const FIELD =
  "w-full h-10 px-3 rounded-lg bg-surface-white border border-border-subtle text-body-md font-body-md text-on-surface placeholder:text-text-secondary focus:outline-none focus:border-primary-container focus:ring-2 focus:ring-primary-container";
const BUTTON_PRIMARY =
  "inline-flex items-center justify-center gap-2 h-11 px-5 rounded-lg bg-primary-container text-on-primary text-label-md font-label-md hover:bg-primary transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-primary-container focus:ring-offset-2";
const BUTTON_QUIET =
  "inline-flex items-center justify-center gap-2 h-11 px-4 rounded-lg bg-surface-white border border-border-subtle text-on-surface text-label-md font-label-md hover:bg-surface-container-low hover:border-border-strong transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-primary-container";

export { BUTTON_PRIMARY, BUTTON_QUIET, FIELD, LABEL };

/** Status pill matching the frame's `ACTIVE` chip. */
export function AccountStatusPill({ account }: { account: ChartOfAccount }) {
  if (!account.is_active) {
    return (
      <span className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-surface-container-low text-text-secondary text-label-sm font-label-sm">
        <Icon name="block" className="text-[14px]" />
        <span>INACTIVE</span>
      </span>
    );
  }
  if (!account.is_postable) {
    return (
      <span className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-warning-bg text-warning-text text-label-sm font-label-sm">
        <Icon name="account_tree" className="text-[14px]" />
        <span>HEADER ONLY</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-success-bg text-success-text text-label-sm font-label-sm">
      <Icon name="check_circle" className="text-[14px]" />
      <span>ACTIVE</span>
    </span>
  );
}

/**
 * One metric tile from the frame's three-up grid. `size="text"` is the frame's
 * ERP-connection tile, whose value is a name rather than a figure.
 */
export function MetricTile({
  label,
  value,
  note,
  noteTone = "secondary",
  size = "amount",
}: {
  label: string;
  value: string;
  note?: string;
  noteTone?: "secondary" | "success" | "warning";
  size?: "amount" | "text";
}) {
  const noteClass =
    noteTone === "success"
      ? "text-success-text"
      : noteTone === "warning"
        ? "text-warning-text"
        : "text-text-secondary";
  return (
    <div className="p-4 rounded-xl bg-page-bg border border-border-subtle flex flex-col gap-1 min-h-[104px]">
      <span className={LABEL}>{label}</span>
      {size === "text" ? (
        <span className="text-title-md font-title-md text-on-surface">{value}</span>
      ) : (
        <div className="flex items-baseline gap-2 flex-wrap">
          <span className="text-financial-amount-lg font-financial-amount-lg text-on-surface tabular-nums">{value}</span>
          {note ? <span className={`text-body-sm font-body-sm ${noteClass}`}>{note}</span> : null}
        </div>
      )}
      {size === "text" && note ? <span className={`text-body-sm font-body-sm ${noteClass}`}>{note}</span> : null}
    </div>
  );
}

/**
 * Inline account editor. Same fields and validation as the pre-Stitch page, so
 * no capability is lost in the migration; every write goes through the AP
 * chart-of-accounts endpoints.
 */
export function AccountEditor({
  draft,
  saving,
  onChange,
  onCancel,
  onSave,
}: {
  draft: AccountDraft;
  saving: boolean;
  onChange: (next: AccountDraft) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const firstField = useRef<HTMLInputElement | null>(null);

  /* Opening the editor is a mode change: move focus to the first input so the
     keyboard user is inside the form they just asked for. */
  useEffect(() => {
    firstField.current?.focus();
  }, [draft.id]);

  return (
    <section
      aria-labelledby="account-editor-title"
      className="bg-surface-white border border-border-subtle rounded-xl p-6 shadow-sm flex flex-col gap-4"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-0.5">
          <h2 id="account-editor-title" className="text-title-md font-title-md text-on-surface">
            {draft.id ? "Edit GL account" : "Add a GL account"}
          </h2>
          <p className="text-body-sm font-body-sm text-text-secondary">
            {draft.id
              ? "Changes apply to future invoice coding. Lines already coded stay on their original account."
              : "Add the account to the chart first — AP coding can only use an account that exists here."}
          </p>
        </div>
        <button type="button" onClick={onCancel} className="p-2 rounded-lg text-text-secondary hover:bg-surface-container-low focus:outline-none focus:ring-2 focus:ring-primary-container" aria-label="Close account form">
          <Icon name="close" className="text-[18px]" />
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <label className="flex flex-col gap-1.5">
          <span className={LABEL}>GL code</span>
          <input
            ref={firstField}
            className={FIELD}
            value={draft.account_code}
            onChange={(event) => onChange({ ...draft, account_code: event.target.value })}
            placeholder="6100"
            autoComplete="off"
            required
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={LABEL}>Account name</span>
          <input
            className={FIELD}
            value={draft.account_name}
            onChange={(event) => onChange({ ...draft, account_name: event.target.value })}
            placeholder="Software & Subscriptions"
            autoComplete="off"
            required
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={LABEL}>Type</span>
          <select
            className={FIELD}
            value={draft.account_type}
            onChange={(event) => onChange({ ...draft, account_type: event.target.value as AccountDraft["account_type"] })}
          >
            {ACCOUNT_TYPES.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={LABEL}>Subtype (optional)</span>
          <input
            className={FIELD}
            value={draft.account_subtype}
            onChange={(event) => onChange({ ...draft, account_subtype: event.target.value })}
            placeholder="operating_expense"
            autoComplete="off"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <label className="inline-flex items-center gap-2 text-body-md font-body-md text-on-surface">
          <input
            type="checkbox"
            checked={draft.is_postable}
            onChange={(event) => onChange({ ...draft, is_postable: event.target.checked })}
          />
          Postable — invoice lines may be coded to it
        </label>
        <label className="inline-flex items-center gap-2 text-body-md font-body-md text-on-surface">
          <input
            type="checkbox"
            checked={draft.is_active}
            onChange={(event) => onChange({ ...draft, is_active: event.target.checked })}
          />
          Active
        </label>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className={BUTTON_QUIET} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={BUTTON_PRIMARY} onClick={onSave} disabled={saving}>
            <Icon name={saving ? "progress_activity" : draft.id ? "save" : "add_circle"} className={`text-[18px]${saving ? " sf-pulse" : ""}`} />
            {saving ? "Saving…" : draft.id ? "Save changes" : "Add account"}
          </button>
        </div>
      </div>
    </section>
  );
}
