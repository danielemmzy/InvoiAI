"use client";

/**
 * Settings access gate.
 *
 * Transcribed from the approved frame `880952b2…` ("09_General_Settings —
 * Permission/Access Restricted"): a centred card on the settings canvas with a
 * lock badge, a `PERMISSION DENIED` pill, the heading, the required permission
 * and a route back to the Work Queue.
 *
 * The frame draws the Stitch placeholder permission name `MANAGE_SETTINGS`; the
 * application reports the real contract key (`settings:update`, see
 * `backend/app/core/permissions.py`), so that is what is shown — a permission
 * name is never invented to match a drawing.
 */

import Link from "next/link";
import "@/app/stitch-features.css";

function Icon({ name, className = "" }: { name: string; className?: string }) {
  return (
    <span aria-hidden="true" className={`material-symbols-outlined ${className}`}>
      {name}
    </span>
  );
}

export default function SettingsAccessGate({
  permission = "settings:update",
  scope = "organization settings",
}: {
  permission?: string;
  scope?: string;
}) {
  return (
    <div className="flex min-h-[70vh] items-center justify-center bg-page-bg p-6">
      <section
        aria-labelledby="access-restricted-heading"
        className="flex w-full max-w-lg flex-col items-center rounded-xl border border-border-subtle bg-surface-white p-8 text-center shadow-sm"
      >
        <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-error-bg">
          <Icon name="lock" className="text-[32px] text-error-text" />
        </div>

        <div className="mb-4 inline-flex h-6 items-center gap-1.5 rounded-full bg-error-bg px-2.5 text-error-text">
          <Icon name="gpp_maybe" className="text-[14px]" />
          <span className="font-label-sm text-label-sm uppercase tracking-wider">Permission denied</span>
        </div>

        <h1 id="access-restricted-heading" className="mb-2 font-headline-md text-headline-md text-on-surface">
          Access restricted
        </h1>

        <p className="mb-8 max-w-md font-body-md text-body-md text-text-secondary">
          You do not have <span className="font-semibold text-on-surface">{permission}</span> permission to view or modify {scope} in
          this workspace.
        </p>

        <Link
          href="/dashboard/work-queue"
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary-container px-6 font-label-md text-label-md font-medium text-on-primary transition-colors hover:bg-primary focus:outline-none focus:ring-2 focus:ring-primary-container focus:ring-offset-2"
        >
          <Icon name="arrow_back" className="text-[18px]" />
          <span>Return to Work Queue</span>
        </Link>
      </section>
    </div>
  );
}
