"use client";

/**
 * Invoice forwarding and ingestion-security surfaces.
 *
 * Approved frames:
 *   13530be0 — Invoice Intake — Forwarding & Security Settings Modal
 *   c320d80f — Invoice Intake — Add Whitelisted Domain Modal
 *   a00e4a85 — Invoice Intake — Rotate Email Address Confirmation
 *
 * Contract reality (published API only exposes `/ap/email-address` GET/POST and
 * `/ap/email-address/rotate`). Address copy and rotation are wired to the real
 * endpoints. Domain allowlist, SPF/DKIM policy, auto-split and quarantine rules
 * have no published endpoint, so they are rendered read-only with an explicit
 * notice — never a saved setting that does not persist.
 */
import { useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { apApi } from "@/api/ap";
import { getErrorMessage } from "@/api/client";
import { useAppStore } from "@/store/useAppStore";
import { MaterialIcon } from "./MaterialIcon";
import "./intake-ops.css";

type Props = { open: boolean; onOpenChange: (open: boolean) => void };

const DOMAIN_PATTERN = /^@?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

/** Address copy + rotate, shared by the modal and the settings page. */
export function useIngestionAddress() {
  const workspace = useAppStore((s) => s.activeWorkspace);
  const cache = useQueryClient();
  const [copyState, setCopyState] = useState("");
  const query = useQuery({
    queryKey: ["ap-email-address", workspace?.id],
    queryFn: apApi.getEmailAddress,
    enabled: Boolean(workspace?.id),
  });
  const provision = useMutation({
    mutationFn: () => apApi.createEmailAddress(),
    onSuccess: async () => { await cache.invalidateQueries({ queryKey: ["ap-email-address", workspace?.id] }); },
  });
  const rotate = useMutation({
    mutationFn: () => apApi.rotateEmailAddress(),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ["ap-email-address", workspace?.id] });
      toast.success("Inbound address rotated. The previous address no longer receives mail.");
    },
    onError: (error) => toast.error(getErrorMessage(error, "Address rotation failed. The current address is unchanged.")),
  });
  const copy = async () => {
    if (!query.data?.email_address) return;
    try {
      await navigator.clipboard.writeText(query.data.email_address);
      setCopyState("Address copied.");
    } catch {
      setCopyState("Could not copy. Select the address to copy it manually.");
    }
  };
  const address = query.data?.email_address || "";
  return {
    address, copyState, copy, provision, rotate, query,
    // Rotation is an organization-level security operation; the backend enforces
    // the same rule, and the UI must not offer an action it cannot authorize.
    canManage: workspace?.role === "owner" || workspace?.role === "admin",
  };
}

export function IntakeSettingsDialog({ open, onOpenChange }: Props) {
  const workspaceName = useAppStore((s) => s.activeWorkspace?.name) || "Workspace";
  const [domainOpen, setDomainOpen] = useState(false);
  const [rotateOpen, setRotateOpen] = useState(false);
  const [autoSplit, setAutoSplit] = useState(false);
  const [quarantine, setQuarantine] = useState(false);
  const settings = useIngestionAddress();

  return <>
    <Dialog.Root open={open} onOpenChange={onOpenChange}><Dialog.Portal>
      <Dialog.Overlay className="ix ix-overlay" />
      <Dialog.Content className="ix ix-modal" aria-describedby={undefined}>
        <div className="ix-mhead">
          <div className="ix-mhead-main">
            <span className="ix-mhead-icon"><MaterialIcon name="forward_to_inbox" size={18} /></span>
            <div className="ix-mhead-copy">
              <div className="ix-mhead-title-row">
                <Dialog.Title className="ix-mhead-title">Invoice Forwarding &amp; Ingestion Security</Dialog.Title>
                <span className="ix-badge ix-badge--muted">Org: {workspaceName}</span>
              </div>
            </div>
          </div>
          <Dialog.Close className="ix-close" aria-label="Close dialog"><MaterialIcon name="close" size={20} /></Dialog.Close>
        </div>

        <div className="ix-mbody">
          <section className="ix-card" aria-label="Dedicated ingestion address">
            <div className="ix-card-head">
              <span className="ix-card-title">Dedicated Ingestion Address</span>
              <span className={`ix-badge ix-badge--dot ${settings.address ? "ix-badge--success" : "ix-badge--warning"}`}>{settings.address ? "Active & Receiving" : "Not configured"}</span>
            </div>
            <div className="ix-address">
              <span className="ix-address-value ix-mono">{settings.query.isPending ? "Loading address…" : settings.address || "No forwarding address configured"}</span>
              <div className="ix-address-actions">
                <button type="button" className="ix-btn ix-btn--white" disabled={!settings.address} onClick={() => void settings.copy()}><MaterialIcon name="content_copy" size={18} />Copy</button>
                <button type="button" className="ix-btn ix-btn--danger-soft" disabled={!settings.canManage || !settings.address} onClick={() => setRotateOpen(true)}><MaterialIcon name="refresh" size={18} />Rotate Address</button>
              </div>
            </div>
            <span className="ix-hint" role="status">{settings.copyState || (settings.canManage ? "Copy the address into your ERP or mailbox forwarding rule." : "Only workspace owners and admins can rotate this address.")}</span>
          </section>

          <section className="ix-card" aria-label="Domain allowlist and security">
            <div className="ix-card-head">
              <div>
                <span className="ix-card-title">Domain Allowlist &amp; Security</span>
                <p className="ix-card-sub">Permitted sender domains authenticated with automated SPF &amp; DKIM handshakes.</p>
              </div>
              <button type="button" className="ix-btn ix-btn--secondary" onClick={() => setDomainOpen(true)}><MaterialIcon name="add" size={18} />Add Domain</button>
            </div>
            <div className="ix-list">
              <div className="ix-list-row">
                <div className="ix-list-copy">
                  <span className="ix-list-title">No sender allowlist entries</span>
                  <span className="ix-list-sub">The published API exposes no allowlist read or write endpoint, so no domains are claimed here.</span>
                </div>
                <span className="ix-badge ix-badge--muted">Unavailable</span>
              </div>
            </div>
          </section>

          <section className="ix-card" aria-label="Auto-split and file quarantine rules">
            <span className="ix-card-title">Auto-Split &amp; File Quarantine Rules</span>
            <div className="ix-toggle-row">
              <div className="ix-toggle-copy">
                <strong>Auto-split multi-invoice PDF files</strong>
                <span>Automatically detects invoice boundaries and splits multi-page PDF attachments into discrete voucher documents.</span>
              </div>
              <span className="ix-toggle-hit"><input type="checkbox" className="ix-check" aria-label="Auto-split multi-invoice PDF files" checked={autoSplit} disabled onChange={(event) => setAutoSplit(event.target.checked)} /></span>
            </div>
            <div className="ix-toggle-row">
              <div className="ix-toggle-copy">
                <strong>Quarantine unverified senders</strong>
                <span>Routes payloads from unrecognized domains or failed SPF/DKIM verifications directly to exception review.</span>
              </div>
              <span className="ix-toggle-hit"><input type="checkbox" className="ix-check" aria-label="Quarantine unverified senders" checked={quarantine} disabled onChange={(event) => setQuarantine(event.target.checked)} /></span>
            </div>
            <div className="ix-notice ix-notice--amber" role="note"><MaterialIcon name="info" size={18} /><p>Auto-split, quarantine routing and sender policy have no published settings endpoint in this workspace. These controls stay read-only so the dialog never implies a rule is enforced when it is not.</p></div>
          </section>
        </div>

        <div className="ix-mfoot">
          <span className="ix-audit"><MaterialIcon name="verified_user" size={18} />Settings source: published intake API</span>
          <div className="ix-mfoot-actions">
            <Dialog.Close className="ix-btn ix-btn--secondary">Close</Dialog.Close>
            <button type="button" className="ix-btn ix-btn--primary" disabled title="No ingestion setting on this dialog is persisted by the published API."><MaterialIcon name="save" size={18} />Save Changes</button>
          </div>
        </div>
      </Dialog.Content>
    </Dialog.Portal></Dialog.Root>

    <AddDomainDialog open={domainOpen} onOpenChange={setDomainOpen} />
    <RotateAddressDialog open={rotateOpen} onOpenChange={setRotateOpen} settings={settings} />
  </>;
}

/** c320d80f — Add Vendor Ingestion Domain to Security Allowlist. */
export function AddDomainDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [domain, setDomain] = useState("");
  const [purpose, setPurpose] = useState("");
  const [ocrOnReceipt, setOcrOnReceipt] = useState(true);
  const [duplicateIsolation, setDuplicateIsolation] = useState(true);
  const trimmed = domain.trim();
  const domainValid = useMemo(() => DOMAIN_PATTERN.test(trimmed), [trimmed]);
  const domainState = trimmed ? (domainValid ? "Format valid" : "Format invalid") : "Not validated";

  return <Dialog.Root open={open} onOpenChange={onOpenChange}><Dialog.Portal>
    <Dialog.Overlay className="ix ix-overlay" />
    <Dialog.Content className="ix ix-modal ix-modal--lg" aria-describedby={undefined}>
      <div className="ix-mhead">
        <div className="ix-mhead-main">
          <span className="ix-mhead-icon"><MaterialIcon name="shield_lock" size={20} /></span>
          <div className="ix-mhead-copy">
            <div className="ix-mhead-title-row">
              <Dialog.Title className="ix-mhead-title">Add Vendor Ingestion Domain to Security Allowlist</Dialog.Title>
              <span className="ix-badge ix-badge--success">ISO 27001 / SOC 2 Type II</span>
            </div>
            <p className="ix-mhead-sub">Authorize inbound invoice forwarding and configure SPF/DKIM/DMARC cryptographic validation for this workspace entity.</p>
          </div>
        </div>
        <Dialog.Close className="ix-close" aria-label="Close dialog"><MaterialIcon name="close" size={20} /></Dialog.Close>
      </div>

      <div className="ix-mbody">
        <div className="ix-field">
          <label className="ix-label" htmlFor="ix-domain">Vendor Domain or Sender Pattern <span className="ix-label-req">*</span></label>
          <input id="ix-domain" className="ix-input ix-mono" value={domain} placeholder="@supplier-domain.com or invoices@supplier-domain.com" onChange={(event) => setDomain(event.target.value)} aria-describedby="ix-domain-hint" />
          <span id="ix-domain-hint" className="ix-hint">{domainState}. Saving is disabled: the workspace API publishes no allowlist endpoint, so no DNS MX, SPF or DKIM probe runs and nothing is stored.</span>
        </div>
        <div className="ix-field">
          <span className="ix-label">Inbound Ingestion Guardrails</span>
          <label className="ix-checkrow">
            <span><input type="checkbox" className="ix-check" checked={ocrOnReceipt} disabled onChange={(event) => setOcrOnReceipt(event.target.checked)} /></span>
            <span className="ix-checkrow-copy"><strong>Trigger instant AI OCR extraction</strong><span>Parse line items, VAT breakdowns and billing tables as soon as a message is accepted.</span></span>
          </label>
          <label className="ix-checkrow">
            <span><input type="checkbox" className="ix-check" checked={duplicateIsolation} disabled onChange={(event) => setDuplicateIsolation(event.target.checked)} /></span>
            <span className="ix-checkrow-copy"><strong>Duplicate isolation</strong><span>Flag identical invoice numbers, amounts or duplicate payload hashes before capture.</span></span>
          </label>
        </div>
        <div className="ix-field">
          <label className="ix-label" htmlFor="ix-purpose">Business Purpose / Contract Reference <span className="ix-label-req">*</span></label>
          <input id="ix-purpose" className="ix-input" value={purpose} placeholder="e.g. Master Services Agreement #MSA-2026-X" onChange={(event) => setPurpose(event.target.value)} />
        </div>
        <div className="ix-notice ix-notice--amber" role="note"><MaterialIcon name="fingerprint" size={18} /><p><strong>Contract gap:</strong> sender allowlisting, SPF/DKIM enforcement and the audit ledger entry are not exposed by the published API. This form validates input only; no policy is written.</p></div>
      </div>

      <div className="ix-mfoot">
        <Dialog.Close className="ix-btn ix-btn--secondary">Cancel &amp; Discard</Dialog.Close>
        <div className="ix-mfoot-actions">
          <button type="button" className="ix-btn ix-btn--white" disabled><MaterialIcon name="wifi_protected_setup" size={18} />Test Connection &amp; Re-check SPF</button>
          <button type="button" className="ix-btn ix-btn--primary" disabled><MaterialIcon name="verified" size={18} />Add &amp; Enforce Domain Allowlist</button>
        </div>
      </div>
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>;
}

/** a00e4a85 — Rotate Inbound Email Address confirmation. */
export function RotateAddressDialog({ open, onOpenChange, settings }: { open: boolean; onOpenChange: (open: boolean) => void } & { settings: ReturnType<typeof useIngestionAddress> }) {
  const [ack, setAck] = useState(false);
  const [ackBounce, setAckBounce] = useState(false);
  const ready = ack && ackBounce && !settings.rotate.isPending;
  const confirm = () => {
    if (!ready) return;
    settings.rotate.mutate(undefined, { onSuccess: () => { setAck(false); setAckBounce(false); onOpenChange(false); } });
  };

  return <Dialog.Root open={open} onOpenChange={onOpenChange}><Dialog.Portal>
    <Dialog.Overlay className="ix ix-overlay ix-overlay--backdrop" />
    <Dialog.Content className="ix ix-modal ix-modal--sm" aria-describedby={undefined}>
      <div className="ix-mhead">
        <div className="ix-mhead-main">
          <span className="ix-mhead-icon ix-mhead-icon--danger"><MaterialIcon name="swap_horizontal_circle" size={22} /></span>
          <div className="ix-mhead-copy">
            <span className="ix-eyebrow">Security Operation • Step 2 of 2</span>
            <Dialog.Title className="ix-mhead-title">Rotate Inbound Email Address — Confirmation &amp; Impact Analysis</Dialog.Title>
          </div>
        </div>
        <Dialog.Close className="ix-close" aria-label="Close modal"><MaterialIcon name="close" size={20} /></Dialog.Close>
      </div>

      <div className="ix-mbody">
        <div className="ix-notice ix-notice--red" role="alert">
          <MaterialIcon name="warning" size={18} />
          <p><strong>Critical operational warning.</strong> Rotating this inbound address will <strong>immediately and permanently invalidate</strong> <code className="ix-mono">{settings.address || "the current address"}</code>. ERP forwarding rules (SAP S/4HANA, Microsoft 365) and vendor billing pipelines delivering to this target will bounce immediately.</p>
        </div>

        <section className="ix-card" aria-label="Current active target">
          <span className="ix-eyebrow">Current active target</span>
          <span className="ix-list-title ix-mono">{settings.address || "No address configured"}</span>
          <span className="ix-card-sub">Revoked on confirmation. Inbound mail to this address is rejected after rotation.</span>
        </section>

        <div className="ix-notice ix-notice--blue" role="note">
          <MaterialIcon name="info" size={18} />
          <p>The replacement address is generated by the rotation endpoint itself, so it cannot be previewed here. The API returns the newly active address immediately after rotation.</p>
        </div>

        <section className="ix-card" aria-label="Dual-step safety confirmation">
          <span className="ix-card-title"><MaterialIcon name="checklist" size={18} /> Dual-Step Safety Confirmation Checklist</span>
          <span className="ix-card-sub">Both operational protocols must be acknowledged before address revocation can proceed.</span>
          <label className="ix-checkrow">
            <span className="ix-toggle-hit"><input type="checkbox" className="ix-check" checked={ack} onChange={(event) => setAck(event.target.checked)} /></span>
            <span className="ix-checkrow-copy"><span>I have notified our IT/Mailbox administrator to update our internal exchange forwarding rules.</span></span>
          </label>
          <label className="ix-checkrow">
            <span className="ix-toggle-hit"><input type="checkbox" className="ix-check" checked={ackBounce} onChange={(event) => setAckBounce(event.target.checked)} /></span>
            <span className="ix-checkrow-copy"><span>I acknowledge that pending inbound attachments currently in transit to the old address may fail delivery.</span></span>
          </label>
        </section>

        {settings.rotate.isError && <div className="ix-notice ix-notice--red" role="alert"><MaterialIcon name="error" size={18} /><p>{getErrorMessage(settings.rotate.error, "Address rotation failed. The current address is unchanged.")}</p></div>}
        <span className="ix-audit"><MaterialIcon name="verified_user" size={16} />Recorded against the authenticated operator. Requires step-up authorization on the API.</span>
      </div>

      <div className="ix-mfoot ix-mfoot--stack">
        <Dialog.Close className="ix-btn ix-btn--white ix-btn--wide"><MaterialIcon name="arrow_back" size={18} />Cancel &amp; Keep Current Address</Dialog.Close>
        <button type="button" className="ix-btn ix-btn--danger ix-btn--wide" disabled={!ready} onClick={confirm} aria-busy={settings.rotate.isPending}>
          <MaterialIcon name={settings.rotate.isPending ? "progress_activity" : "gpp_maybe"} size={18} />
          {settings.rotate.isPending ? "Rotating address…" : "Confirm Address Rotation (Immediate Invalidation)"}
        </button>
      </div>
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>;
}
