"use client";
// Access gate — /access-restricted
//
// Approved board AUTH-10 "Session expired / access restricted" (Premium Screen
// Review p. 6, corrected boards-v2 panel 2). No form fields: two factual
// callouts and the two actions the board draws.

import Link from "next/link";
import { AuthBoardLayout } from "@/components/auth/AuthBoardLayout";

export default function AccessRestrictedPage() {
  return (
    <AuthBoardLayout offset="low">
      <header>
        <h1 className="au-title au-title--sm">Session expired / access restricted</h1>
        <p className="au-lede">Secure access to your InvoiAI workspace.</p>
      </header>

      <div className="au-form-body">
        <div className="au-callout" data-tone="warning">
          <span className="au-callout-icon" aria-hidden="true">
            !
          </span>
          <span>
            <strong>Session expired</strong>
            <span>Sign in again to continue where you left off</span>
          </span>
        </div>

        <div className="au-callout" data-tone="danger">
          <span className="au-callout-icon" aria-hidden="true">
            !
          </span>
          <span>
            <strong>Restricted access</strong>
            <span>Ask company administrator; no privileged data</span>
          </span>
        </div>

        <div className="au-actions">
          <Link href="/login" className="au-submit" style={{ textDecoration: "none" }}>
            Sign in again
          </Link>
          <Link href="/login" className="au-secondary" style={{ textDecoration: "none" }}>
            Switch company
          </Link>
        </div>
      </div>
    </AuthBoardLayout>
  );
}
