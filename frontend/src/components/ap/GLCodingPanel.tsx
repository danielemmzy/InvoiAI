"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import toast from "react-hot-toast";
import { useQueryClient } from "@tanstack/react-query";
import { apApi } from "@/api/ap";
import type { InvoiceCoding } from "@/api/ap";
import { getErrorMessage } from "@/api/client";
import { ApField } from "@/components/documents/APMatchingPanel";
import { useAPActionAccess, useApproveCodings, useChartOfAccounts, useDocumentCodings } from "@/hooks/useAP";
import { createAPActionGate } from "@/lib/ap-actions";

interface Props {
  invoiceId: string;
  currency?: string | null;
  apStatus: string;
  glCodingStatus: string | null;
  lineItems: Array<{
    id: string;
    description?: string | null;
    quantity?: number | null;
    unit_price?: number | null;
    amount?: number | null;
    gl_account_id?: string | null;
    gl_account_code?: string | null;
    gl_account_name?: string | null;
  }>;
  onCodingSaved: () => void;
  /** Lets the AP-11 board action bar run the guarded coding confirmation. */
  actionRef?: { current: (() => void) | null };
  /** Advances the wizard after the service confirms the coding approval. */
  onContinue?: () => void;
}

export default function GLCodingPanel({
  invoiceId,
  currency,
  apStatus,
  glCodingStatus,
  lineItems,
  onCodingSaved,
  actionRef,
  onContinue,
}: Props) {
  const access = useAPActionAccess();
  const accountsQuery = useChartOfAccounts();
  const codingsQuery = useDocumentCodings(invoiceId);
  const approval = useApproveCodings();
  const qc = useQueryClient();
  const gate = useRef(createAPActionGate());
  const [saving, setSaving] = useState<string | null>(null);
  const codings = useMemo<Record<string, InvoiceCoding>>(
    () => Object.fromEntries((codingsQuery.data ?? []).filter((coding) => coding.line_item_id).map((coding) => [coding.line_item_id as string, coding])),
    [codingsQuery.data],
  );
  const loadingAccounts = accountsQuery.isLoading || codingsQuery.isLoading;
  const approving = approval.isPending;

  const postableAccounts = useMemo(() => {
    return (accountsQuery.data ?? []).filter((a) => a.is_active && a.is_postable);
  }, [accountsQuery.data]);

  const accountOptions = useMemo(() => {
    return postableAccounts.map((a) => ({
      value: a.id,
      label: `${a.account_code} — ${a.account_name}`,
      code: a.account_code,
      name: a.account_name,
    }));
  }, [postableAccounts]);

  const handleSave = async (lineItemId: string, glAccountId: string, amount?: number) => {
    if (!access.canManage || saving === lineItemId) return;
    await gate.current.run(`coding:${lineItemId}`, async () => {
      setSaving(lineItemId);
      try {
        const account = postableAccounts.find((a) => a.id === glAccountId);
        if (!account) throw new Error("Account not found");

        await apApi.saveLineCoding(invoiceId, lineItemId, {
          gl_account_id: glAccountId,
          amount,
        });

        // No optimistic coding: the saved line is read back from the server's own coding record.
        await qc.invalidateQueries({ queryKey: ["ap-codings", invoiceId, access.workspace] });
        toast.success(`Saved ${account.account_code} — ${account.account_name}`);
        onCodingSaved();
      } catch (err) {
        toast.error(getErrorMessage(err, "Could not save coding."));
      } finally {
        setSaving(null);
      }
    });
  };

  const handleCreateRule = async (lineItemId: string, glAccountId: string, description: string) => {
    if (!access.canManage) return;
    const account = postableAccounts.find((a) => a.id === glAccountId);
    if (!account) return;
    try {
      await apApi.createCodingRule({
        name: `Auto-code: ${description.slice(0, 40)}`,
        description: `Auto-assign ${account.account_code} ${account.account_name} for similar lines`,
        description_pattern: description,
        gl_account_id: glAccountId,
        priority: 100,
      });
      toast.success("Coding rule created — future similar lines will be auto-coded");
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not create rule."));
    }
  };

  const handleApproveCodings = async () => {
    if (!access.canManage || approving || saving || glCodingStatus === "approved") return;
    await gate.current.run("coding:approve", async () => {
      try {
        const result = await approval.execute({ documentId: invoiceId });
        if (result) {
          onCodingSaved();
          onContinue?.();
        }
      } catch {
        // The mutation reports the server error; the coding stays editable.
      }
    });
  };

  useEffect(() => {
    if (!actionRef) return;
    actionRef.current = () => { void handleApproveCodings(); };
    return () => { actionRef.current = null; };
  });

  if (loadingAccounts) {
    return (
      <div className="ap-wiz-form">
        <p className="ap-wiz-notice" role="status"><Loader2 className="spin" size={16} /> Loading accounts and saved codings…</p>
      </div>
    );
  }

  const isCodingPhase = apStatus === "coding" || apStatus === "coding_exception";
  const hasActiveAccount = (line: Props["lineItems"][number]) => {
    const accountId = codings[line.id]?.gl_account_id || line.gl_account_id;
    return Boolean(accountId && postableAccounts.some((account) => account.id === accountId));
  };
  const codedLineCount = lineItems.filter(hasActiveAccount).length;
  const allLinesCoded = lineItems.length > 0 && codedLineCount === lineItems.length;
  const formatAmount = (value: number | null | undefined) => {
    if (value == null || !Number.isFinite(value)) return "—";
    if (!currency) return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    try {
      return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(value);
    } catch {
      return `${currency} ${value.toFixed(2)}`;
    }
  };

  return (
    <div className="ap-wiz-form">
      {!isCodingPhase ? (
        <p className="ap-wiz-notice" role="status">
          GL coding is not the active workflow step for this invoice; the saved coding is shown read-only.
        </p>
      ) : null}
      <p className="ap-wiz-note">
        Each line needs a postable account. Manual saves survive re-coding.{" "}
        {accountOptions.length === 0 && <span style={{ color: "var(--v3-error-fg)" }}> No postable accounts — add them in Settings → Accounting first.</span>}
      </p>

      {lineItems.length === 0 && <p className="ap-wiz-notice">No line items found on this invoice.</p>}

      {(accountsQuery.isError || codingsQuery.isError) && (
        <p className="ap-wiz-notice ap-wiz-notice--error" role="alert">
          Could not load accounts or coding.{" "}
          <button type="button" className="ap-wiz-back" onClick={() => { void accountsQuery.refetch(); void codingsQuery.refetch(); }}>Retry</button>
        </p>
      )}
      {!access.isLoading && !access.canManage && (
        <p className="ap-wiz-notice">Finance management permission is required to change or approve coding.</p>
      )}
      {(glCodingStatus === "approved" || approval.isSuccess) && (
        <p className="ap-wiz-notice" role="status">Line coding approved. Submit for approval separately when the invoice is ready.</p>
      )}
      {approval.isError && (
        <p className="ap-wiz-notice ap-wiz-notice--error" role="alert">Coding approval was not confirmed. Check the invoice status before retrying.</p>
      )}

      {lineItems.map((line, index) => {
        const coding = codings[line.id];
        const hasAccount = coding?.gl_account_id || line.gl_account_id;
        const accountCode = coding?.account_code || line.gl_account_code;
        const accountName = coding?.account_name || line.gl_account_name;
        const confidence = coding?.confidence;
        const source = coding?.source || (line.gl_account_id ? "manual" : "none");
        const currentAccountId = coding?.gl_account_id || line.gl_account_id || "";
        const currentAccountIsSelectable = postableAccounts.some((a) => a.id === currentAccountId);
        const suggestion = coding?.reasoning
          || (accountCode ? `${accountCode} • ${accountName ?? "account from matched history"}` : "");
        return (
          <div key={line.id} className="ap-wiz-card" style={{ padding: 0, boxShadow: "none", border: "1px solid var(--v3-border)", background: "transparent" }}>
            <div style={{ padding: "10px 14px 0", color: "var(--v3-fg-muted)", fontSize: "var(--v3-fs-caption)", fontWeight: 600 }}>
              Line {index + 1}{line.description ? ` · ${line.description}` : ""}
            </div>
            <div className="ap-wiz-form" style={{ padding: 14 }}>
              <ApField label="GL account" htmlFor={`gl-account-${line.id}`}>
                <select
                  id={`gl-account-${line.id}`}
                  className="v3-select"
                  value={currentAccountId}
                  onChange={(event) => event.target.value && handleSave(line.id, event.target.value, line.amount ?? undefined)}
                  disabled={!isCodingPhase || !access.canManage || saving === line.id || approving || accountOptions.length === 0}
                >
                  <option value="" disabled>
                    {hasAccount ? "Inventory / returned account code" : "Inventory / returned account code"}
                  </option>
                  {hasAccount && !currentAccountIsSelectable && (
                    <option value={currentAccountId} disabled>
                      {accountCode || "Existing account"} — inactive or unavailable
                    </option>
                  )}
                  {accountOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </ApField>

              <ApField label="Cost centre / department" htmlFor={`cost-centre-${line.id}`}>
                <input
                  id={`cost-centre-${line.id}`}
                  className="v3-input"
                  placeholder="Select if supported"
                  value=""
                  readOnly
                  disabled
                  title="Cost-centre allocation is not supported by the mounted coding contract."
                />
              </ApField>

              <ApField label="Split / allocation amount" htmlFor={`allocation-${line.id}`}>
                <input
                  id={`allocation-${line.id}`}
                  className="v3-input"
                  value={formatAmount(line.amount)}
                  placeholder="£12,000"
                  readOnly
                />
              </ApField>

              <ApField label="AI suggestion" htmlFor={`suggestion-${line.id}`}>
                <input
                  id={`suggestion-${line.id}`}
                  className="v3-input"
                  value={suggestion}
                  placeholder="Inventory account • reason based on matched history"
                  readOnly
                />
              </ApField>

              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 10, minHeight: 24 }}>
                {hasAccount && (
                  <span className="ap-wiz-note">
                    {source === "manual" ? "Manual" : source === "ai_suggested" ? "AI" : source === "rule" ? "Rule" : source === "historical" ? "History" : source}
                    {confidence != null ? ` · ${confidence}% confidence` : ""}
                  </span>
                )}
                {hasAccount && currentAccountIsSelectable && (
                  <button
                    type="button"
                    className="ap-wiz-back"
                    onClick={() => handleCreateRule(line.id, currentAccountId, line.description || "")}
                    disabled={!access.canManage || saving === line.id || approving}
                    title="Save as coding rule for future similar lines"
                  >
                    <Sparkles size={14} aria-hidden="true" /> Save coding rule
                  </button>
                )}
                {saving === line.id && <Loader2 className="spin" size={16} style={{ color: "var(--v3-success-fg)" }} />}
              </div>
            </div>
          </div>
        );
      })}

      {lineItems.length > 0 && (
        <p className="ap-wiz-note" role="status">
          <strong style={{ color: allLinesCoded ? "var(--v3-success-fg)" : "var(--v3-warning-fg)" }}>
            {allLinesCoded ? "All lines coded" : `${codedLineCount} of ${lineItems.length} lines coded`}
          </strong>
        </p>
      )}
    </div>
  );
}
