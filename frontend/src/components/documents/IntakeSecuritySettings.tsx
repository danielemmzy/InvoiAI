"use client";

/**
 * Invoice Intake & Email Forwarding Settings — approved frame 7a5a84fc
 * ("Invoice Intake — Strict Domain Allowlist & SPF Security", Security
 * Policies tab). Route: /dashboard/settings/intake
 *
 * The dedicated inbound address is real (`/ap/email-address`). Copy and address
 * rotation are wired to the published endpoints. Sender allowlisting, SPF/DKIM
 * enforcement, auto-split and quarantine policy have no published endpoint in
 * this workspace, so those controls render disabled with an explicit contract
 * notice instead of pretending a policy is stored or enforced.
 */
import { useState } from "react";
import Link from "next/link";
import { useAppStore } from "@/store/useAppStore";
import { MaterialIcon } from "./MaterialIcon";
import { AddDomainDialog, IntakeSettingsDialog, RotateAddressDialog, useIngestionAddress } from "./IntakeSettingsDialog";
import "./intake-ops.css";

const TABS = [
  { key: "routing", label: "Mailbox Routing", icon: "inbox" },
  { key: "security", label: "Security Policies", icon: "verified_user" },
  { key: "ocr", label: "OCR Extraction Rules", icon: "document_scanner" },
  { key: "duplicates", label: "Duplicate Guardrails", icon: "copy_all" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

export default function IntakeSecuritySettings({ initialTab = "security" }: { initialTab?: TabKey }) {
  const [tab, setTab] = useState<TabKey>(initialTab);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [domainOpen, setDomainOpen] = useState(false);
  const [rotateOpen, setRotateOpen] = useState(false);
  const settings = useIngestionAddress();
  const workspace = useAppStore((s) => s.activeWorkspace);

  return <div className="ix">
    <div className="ix-page">
      <div className="ix-crumb-row">
        <nav className="ix-crumb" aria-label="Breadcrumb">
          <Link href="/dashboard/settings">Settings</Link>
          <MaterialIcon name="chevron_right" size={16} />
          <span>Entity Configuration ({workspace?.name || "workspace"})</span>
          <MaterialIcon name="chevron_right" size={16} />
          <strong>Security Policies &amp; Ingestion</strong>
        </nav>
        <span className="ix-state-pill">Ingestion API: address provisioning only</span>
      </div>

      <section className="ix-panel" aria-label="Invoice intake and email forwarding settings">
        <div className="ix-panel-head">
          <div className="ix-panel-head-main">
            <div className="ix-panel-title-row">
              <span className="ix-panel-icon"><MaterialIcon name="mark_email_read" size={22} /></span>
              <h1>Invoice Intake &amp; Email Forwarding Settings</h1>
            </div>
            <p className="ix-panel-sub">Configure automated mailbox routing, OCR extraction thresholds and duplicate guardrails for <strong>{workspace?.name || "this workspace"}</strong>.</p>
          </div>
          <Link href="/dashboard/upload" className="ix-close" aria-label="Close settings"><MaterialIcon name="close" size={22} /></Link>
        </div>

        <nav className="ix-tabs" aria-label="Intake settings sections">
          {TABS.map((item) => <button key={item.key} type="button" className={`ix-tab${tab === item.key ? " active" : ""}`} aria-current={tab === item.key ? "page" : undefined} onClick={() => setTab(item.key)}>
            <MaterialIcon name={item.icon} size={18} />{item.label}
          </button>)}
        </nav>

        <div className="ix-panel-body">
          {tab !== "security" && <section className="ix-section" aria-label="Section availability">
            <div className="ix-section-head"><h2>{TABS.find((item) => item.key === tab)?.label}</h2><span className="ix-badge ix-badge--muted">Not published</span></div>
            <p className="ix-panel-sub">The published workspace API exposes no endpoint for this intake setting, so this section stays empty rather than showing a configuration that would not be enforced. Sender policy, auto-split and duplicate thresholds are documented in the ingestion contract gap list.</p>
          </section>}

          {tab === "security" && <>
            <section className="ix-section" aria-label="Dedicated inbound AP endpoint">
              <div className="ix-section-head">
                <div className="ix-endpoint-row">
                  <h3>Dedicated Inbound AP Endpoint</h3>
                  <span className={`ix-badge ix-badge--dot ${settings.address ? "ix-badge--success" : "ix-badge--warning"}`}>{settings.address ? "ACTIVE & RECEIVING" : "NOT CONFIGURED"}</span>
                </div>
                <span className="ix-foot-note">TLS 1.3 • Encrypted rest &amp; transit</span>
              </div>
              <div className="ix-endpoint">
                <div className="ix-endpoint-row">
                  <span className="ix-endpoint-icon"><MaterialIcon name="alternate_email" size={20} /></span>
                  <div className="ix-endpoint-copy">
                    <span className="ix-endpoint-label">Target ingestion email</span>
                    <span className="ix-endpoint-value ix-mono">{settings.query.isPending ? "Loading address…" : settings.address || "No forwarding address configured"}</span>
                  </div>
                </div>
                <div className="ix-mfoot-actions">
                  <button type="button" className="ix-btn ix-btn--white" disabled={!settings.address} onClick={() => void settings.copy()}><MaterialIcon name="content_copy" size={18} />Copy Address</button>
                  <button type="button" className="ix-btn ix-btn--white" disabled={!settings.canManage || !settings.address} onClick={() => setRotateOpen(true)}><MaterialIcon name="cached" size={18} />Rotate Address</button>
                </div>
              </div>
              <span className="ix-foot-note"><MaterialIcon name="info" size={16} />Forwarded mail must carry PDF, TIFF, JPEG, PNG or UBL XML attachments. Accepted upload size is capped per document by the upload API.</span>
              <span className="ix-foot-note" role="status">{settings.copyState}</span>
            </section>

            <section className="ix-section" aria-label="Sender ingestion and domain verification policy">
              <div className="ix-section-head">
                <div>
                  <h2>Sender Ingestion &amp; Domain Verification Policy</h2>
                  <p className="ix-panel-sub">Determine inbound verification strictness and attachment quarantine handling.</p>
                </div>
                <span className="ix-badge ix-badge--neutral"><MaterialIcon name="shield" size={16} />Policy contract not published</span>
              </div>
              <div className="ix-radio-list">
                <div className="ix-radio-card">
                  <span className="ix-radio-hit"><input type="radio" className="ix-check" name="ix-sender-policy" aria-label="Accept from any sender (not configurable)" disabled /></span>
                  <span className="ix-radio-copy"><strong>Accept from any sender</strong><span>Filtered continuously through adaptive spam, DKIM/SPF verification and payload sandboxing. Best suited to variable vendor bases without fixed domains.</span></span>
                </div>
                <div className="ix-radio-card ix-radio-card--selected">
                  <div className="ix-radio-hit"><input type="radio" className="ix-check" name="ix-sender-policy" aria-label="Strict approved senders only (not configurable)" disabled /></div>
                  <div className="ix-radio-copy" style={{ flex: 1 }}>
                    <div className="ix-section-head" style={{ gap: 12 }}>
                      <strong>Strict Approved Senders &amp; Vendor Domains Only</strong>
                      <span className="ix-badge ix-badge--warning">Not enforced</span>
                    </div>
                    <span>Requires cryptographic authentication: only mail passing SPF/DKIM from explicitly approved corporate domains or ERP-matched vendors is parsed.</span>
                  </div>
                </div>
              </div>
              <div className="ix-notice ix-notice--amber" role="note"><MaterialIcon name="info" size={18} /><p>Neither sender policy is configurable through the published API, so no enforcement state is claimed. The reference composition is preserved and both options are disabled.</p></div>
            </section>

            <section className="ix-section" aria-label="Configured ingestion allowlist">
              <div className="ix-section-head">
                <div>
                  <h3>Configured Ingestion Allowlist</h3>
                  <span className="ix-foot-note">Cryptographic match against RFC 7208 / RFC 6376</span>
                </div>
                <button type="button" className="ix-btn ix-btn--secondary" style={{ minHeight: 40 }} onClick={() => setDomainOpen(true)}><MaterialIcon name="add" size={18} />Add Allowed Domain</button>
              </div>
              <div className="ix-list">
                <div className="ix-list-row">
                  <div className="ix-list-main">
                    <span className="ix-list-mark"><MaterialIcon name="shield" size={18} /></span>
                    <div className="ix-list-copy">
                      <span className="ix-list-title">No allowlist entries returned</span>
                      <span className="ix-list-sub">The allowlist read endpoint is not published, so no domain is displayed or implied.</span>
                    </div>
                  </div>
                  <span className="ix-badge ix-badge--muted">Unavailable</span>
                </div>
              </div>
            </section>

            <section className="ix-section" aria-label="Strict policy enforcement and quarantine guardrails">
              <h3>Strict Policy Enforcement &amp; Quarantine Guardrails</h3>
              <label className="ix-checkrow">
                <span className="ix-toggle-hit"><input type="checkbox" className="ix-check" disabled aria-label="Reject emails with failed SPF/DKIM authentication" /></span>
                <span className="ix-checkrow-copy"><strong>Reject emails with failed SPF/DKIM authentication</strong><span>Incoming envelopes failing DMARC alignment are dropped at the edge relay with an SMTP 550 reject.</span></span>
              </label>
              <label className="ix-checkrow">
                <span className="ix-toggle-hit"><input type="checkbox" className="ix-check" disabled aria-label="Quarantine non-allowlisted sender attachments" /></span>
                <span className="ix-checkrow-copy"><strong>Quarantine non-allowlisted sender attachments</strong><span>Valid SPF/DKIM mail from unlisted senders does not trigger OCR parsing; payloads are held for manual review.</span></span>
              </label>
              <label className="ix-checkrow">
                <span className="ix-toggle-hit"><input type="checkbox" className="ix-check" disabled aria-label="Notify the AP lead on unauthorized domain attempts" /></span>
                <span className="ix-checkrow-copy"><strong>Notify the Accounts Payable lead on unauthorized domain attempts</strong><span>Dispatch a security digest when a suspicious envelope is dropped.</span></span>
              </label>
            </section>

            <section className="ix-section" aria-label="Audit trail and compliance record">
              <div className="ix-endpoint-row" style={{ alignItems: "flex-start" }}>
                <span className="ix-endpoint-icon"><MaterialIcon name="policy" size={20} /></span>
                <div className="ix-endpoint-copy">
                  <span className="ix-endpoint-value">Audit Trail &amp; Regulatory Compliance Record</span>
                  <span className="ix-foot-note">Any change to sender allowlists is recorded in immutable audit logs with operator, IP and timestamp.</span>
                </div>
              </div>
              <div className="ix-foot-note"><MaterialIcon name="verified" size={16} />No policy version recorded — policy endpoints are not published, so there is no version to cite.</div>
            </section>
          </>}
        </div>

        <div className="ix-panel-foot">
          <span className="ix-panel-foot-info"><MaterialIcon name="history" size={18} />No recorded policy change for this workspace</span>
          <div className="ix-mfoot-actions">
            <Link href="/dashboard/upload" className="ix-btn ix-btn--secondary">Cancel</Link>
            <button type="button" className="ix-btn ix-btn--primary" disabled title="Sender policy endpoints are not published; there is nothing to persist."><MaterialIcon name="save" size={18} />Save Security Policies</button>
          </div>
        </div>
      </section>
    </div>

    <IntakeSettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    <AddDomainDialog open={domainOpen} onOpenChange={setDomainOpen} />
    <RotateAddressDialog open={rotateOpen} onOpenChange={setRotateOpen} settings={settings} />
  </div>;
}
