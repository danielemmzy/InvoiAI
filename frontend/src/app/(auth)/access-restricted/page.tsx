"use client";
// Access gate — /access-restricted
//
// Approved board AUTH-10 "Session expired / access restricted" (Premium Screen
// Review p. 6, corrected boards-v2 panel 2). No form fields: two factual
// callouts and the two actions the board draws.

import { ButtonLink } from "@/components/v3";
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
          <div className="au-callout-head">
            <span className="au-callout-icon" aria-hidden="true">
              <span className="sk-i sk-i-18">description</span>
            </span>
            <strong>Session expired</strong>
          </div>
          <p className="au-callout-body">Sign in again to continue where you left off</p>
        </div>

        <div className="au-callout" data-tone="danger">
          <div className="au-callout-head">
            <span className="au-callout-icon" aria-hidden="true">
              <span className="sk-i sk-i-18">lock</span>
            </span>
            <strong>Restricted access</strong>
          </div>
          <p className="au-callout-body">Ask company administrator; no privileged data</p>
        </div>

        <div className="au-actions">
          <ButtonLink href="/login" className="au-btn--primary">
            Sign in again
          </ButtonLink>
          <ButtonLink href="/login" variant="secondary" className="au-btn--secondary">
            Switch company
          </ButtonLink>
        </div>
      </div>
    </AuthBoardLayout>
  );
}
