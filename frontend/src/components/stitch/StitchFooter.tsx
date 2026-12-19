"use client";

import Link from "next/link";

/**
 * Shared dashboard footer.
 *
 * Provided for page families that need one, but deliberately **not mounted** by
 * StitchShell: none of the approved Stitch frames for Work Queue, Purchase
 * Order Detail, Exceptions or Approvals include a footer, and adding one would
 * change every frame's height. A page that needs legal or support links mounts
 * this inside `.sk-canvas` rather than inventing its own.
 */
export function StitchFooter({
  supportHref = "/dashboard/settings",
  note,
}: {
  supportHref?: string;
  note?: string;
}) {
  return (
    <footer className="sk-footer">
      <span className="sk-footer-note">
        {note ?? "InvoiAI — financial operations for accounts payable"}
      </span>
      <nav className="sk-footer-links" aria-label="Footer">
        <Link href={supportHref}>Settings</Link>
        <Link href="/dashboard/insights">Reports</Link>
      </nav>
    </footer>
  );
}

export default StitchFooter;
