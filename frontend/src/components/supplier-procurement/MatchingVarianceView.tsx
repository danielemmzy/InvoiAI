"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { settingsApi } from "@/api/settings";
import { getErrorMessage } from "@/api/client";
import { Icon, errorDetail, errorStatus, isDenied } from "./ui";

interface RuleDraft {
  priceTolerance: string;
  absoluteCap: string;
  autoApprove: boolean;
  quantityTolerance: string;
  overDelivery: string;
  taxWaive: string;
  freightSurcharge: string;
}

const DEFAULTS: RuleDraft = {
  priceTolerance: "0",
  absoluteCap: "0",
  autoApprove: false,
  quantityTolerance: "0",
  overDelivery: "0",
  taxWaive: "0",
  freightSurcharge: "0",
};

function readMatching(settings: Awaited<ReturnType<typeof settingsApi.get>> | undefined): { draft: RuleDraft; extra: Record<string, unknown> } {
  const policy = (settings?.settings.policy_settings ?? {}) as Record<string, unknown>;
  const ap = (policy.ap ?? {}) as Record<string, unknown>;
  const matching = (ap.matching ?? {}) as Record<string, unknown>;
  const num = (key: string, fallback = 0) => {
    const v = matching[key];
    return typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? String(v) : String(fallback);
  };
  return {
    draft: {
      priceTolerance: num("price_tolerance_percent"),
      absoluteCap: num("amount_tolerance"),
      autoApprove: Boolean(matching.auto_approve_within_tolerance ?? false),
      quantityTolerance: num("quantity_tolerance_percent"),
      overDelivery: num("over_delivery_tolerance_percent"),
      taxWaive: num("tax_tolerance"),
      freightSurcharge: num("freight_surcharge_tolerance"),
    },
    extra: matching,
  };
}

export function MatchingVarianceView({
  onViewOrders,
  onViewReceipts,
  orderCount,
  receiptCount,
}: {
  onViewOrders: () => void;
  onViewReceipts: () => void;
  orderCount: number;
  receiptCount: number;
}) {
  const qc = useQueryClient();
  const settings = useQuery({
    queryKey: ["organization-settings-matching"],
    queryFn: settingsApi.get,
    staleTime: 30_000,
    retry: false,
  });
  const parsed = useMemo(() => readMatching(settings.data), [settings.data]);
  const [draftOverride, setDraftOverride] = useState<RuleDraft | null>(null);
  const draft = draftOverride ?? parsed.draft;
  const extra = parsed.extra;
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testAmount, setTestAmount] = useState("1000");
  const [testQty, setTestQty] = useState("10");
  function updateDraft(patch: Partial<RuleDraft>) {
    setDraftOverride((prev) => ({ ...(prev ?? parsed.draft), ...patch }));
  }

  const save = useMutation({
    mutationFn: async () => {
      const matching = {
        ...extra,
        price_tolerance_percent: Number(draft.priceTolerance || 0),
        amount_tolerance: Number(draft.absoluteCap || 0),
        auto_approve_within_tolerance: draft.autoApprove,
        quantity_tolerance_percent: Number(draft.quantityTolerance || 0),
        over_delivery_tolerance_percent: Number(draft.overDelivery || 0),
        tax_tolerance: Number(draft.taxWaive || 0),
        freight_surcharge_tolerance: Number(draft.freightSurcharge || 0),
      };
      return settingsApi.update({ policy_settings: { ap: { matching } } });
    },
    onSuccess: (fresh) => {
      qc.setQueryData(["organization-settings-matching"], fresh);
      setDraftOverride(null);
      toast.success("Matching tolerance rules saved.");
    },
    onError: (err) => toast.error(getErrorMessage(err, "Could not save matching tolerance rules.")),
  });

  function validate(): string | null {
    const values: Array<[string, string, number]> = [
      ["Price variance tolerance", draft.priceTolerance, 100],
      ["Absolute dollar cap", draft.absoluteCap, 1_000_000],
      ["Quantity tolerance", draft.quantityTolerance, 100],
      ["Over-delivery threshold", draft.overDelivery, 100],
      ["Tax tolerance", draft.taxWaive, 100],
      ["Freight surcharge tolerance", draft.freightSurcharge, 100],
    ];
    for (const [label, raw, max] of values) {
      const n = Number(raw);
      if (raw.trim() === "" || !Number.isFinite(n) || n < 0) return `${label} must be a number of 0 or greater.`;
      if (n > max) return `${label} cannot exceed ${max}.`;
    }
    return null;
  }

  function handleSave() {
    const error = validate();
    if (error) {
      toast.error(error);
      return;
    }
    save.mutate();
  }

  function testRules() {
    const pct = Number(draft.priceTolerance || 0);
    const cap = Number(draft.absoluteCap || 0);
    const amount = Number(testAmount || 0);
    const qty = Number(testQty || 0);
    if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(qty) || qty <= 0) {
      setTestResult("Enter a positive sample amount and quantity.");
      return;
    }
    const pctAllowance = amount * (pct / 100);
    const allowed = cap > 0 ? Math.min(pctAllowance, cap) : pctAllowance;
    setTestResult(`Sample ${amount.toLocaleString(undefined, { minimumFractionDigits: 2 })} × ${qty} units: allowed price variance is ${allowed.toLocaleString(undefined, { minimumFractionDigits: 2 })} (${pct}% or cap ${cap.toLocaleString(undefined, { minimumFractionDigits: 2 })}; lesser applies). Quantity tolerance ${draft.quantityTolerance}% strict against receipt.`);
  }

  const accessDenied = isDenied(settings.error);
  const mfaDenied = errorStatus(settings.error) === 403;
  const missingSettings = errorStatus(settings.error) === 404;

  return (
    <div className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-1 border-b border-[#DCE3F7]">
        <div className="space-y-1">
          <nav className="flex items-center gap-1 sp-label-sm text-[#5D6886] uppercase tracking-wider">
            <button type="button" onClick={onViewOrders} className="hover:text-[#151A32]">Operations</button>
            <Icon name="chevron_right" size={14} />
            <button type="button" onClick={onViewOrders} className="hover:text-[#151A32]">Purchase Orders &amp; Receipts</button>
            <Icon name="chevron_right" size={14} />
            <span className="text-[#0040DB] font-semibold">Matching Variance Rules</span>
          </nav>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="sp-headline-md text-[#151A32] tracking-tight">Matching Variance Rules &amp; Tolerances</h1>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#ECECFF] text-[#0040DB] sp-label-sm"><span className="w-1.5 h-1.5 rounded-full bg-[#315CF6]" />Global Procurement Policy • 3-Way Match Active</span>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button type="button" onClick={() => { setDraftOverride(null); setTestResult(null); }} className="min-h-[44px] px-4 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-label-md hover:bg-[#F3F2FF]">Cancel</button>
          <button type="button" onClick={testRules} className="min-h-[44px] px-4 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-label-md hover:bg-[#F3F2FF] flex items-center gap-2"><Icon name="science" size={18} className="text-[#315CF6]" />Test Rules on Sample Invoice</button>
          <button type="button" onClick={handleSave} disabled={save.isPending || accessDenied || settings.isError && !missingSettings} className="min-h-[44px] px-4 rounded-lg bg-[#315CF6] hover:bg-[#0040DB] text-white sp-label-md shadow flex items-center gap-2 disabled:opacity-50">
            {save.isPending ? <Icon name="progress_activity" size={18} className="sp-spin" /> : <Icon name="check" size={18} />}Save Tolerance Rules
          </button>
        </div>
      </div>

      {settings.isError && (
        <div role="alert" className="p-4 rounded-xl bg-[#FDF1F2] border border-[#B4232F]/25 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <Icon name="error" size={18} className="text-[#B4232F] mt-0.5" />
            <div>
              <p className="sp-title-sm text-[#B4232F]">{accessDenied ? "Access restricted" : mfaDenied ? "Financial MFA verification required" : "Unable to load matching tolerance rules"}</p>
              <p className="sp-body-sm text-[#B4232F] mt-0.5">{mfaDenied && !accessDenied ? "Organization settings require a fresh financial MFA step-up. Re-authenticate with MFA to view or update tolerance rules." : errorDetail(settings.error, "The workspace tolerance settings could not be loaded.")}</p>
            </div>
          </div>
          <button type="button" onClick={() => void settings.refetch()} className="min-h-[38px] px-3 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md shrink-0">Retry</button>
        </div>
      )}

      {testResult && <div role="status" className="p-4 rounded-xl bg-[#ECECFF] border border-[#BFCBFF] sp-body-sm text-[#151A32] flex items-center justify-between gap-3"><span>{testResult}</span><button type="button" aria-label="Dismiss test result" onClick={() => setTestResult(null)}><Icon name="close" size={16} /></button></div>}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl p-4 border border-[#DCE3F7] shadow-sm">
          <div className="flex items-center justify-between mb-2"><span className="sp-label-sm text-[#5D6886] uppercase">Price Variance Tolerance</span><div className="w-8 h-8 rounded-lg bg-[#F3F2FF] flex items-center justify-center text-[#315CF6]"><Icon name="sell" size={18} /></div></div>
          <span className="sp-financial-lg text-[#151A32] tracking-tight">±{Number(draft.priceTolerance || 0)}% or Max ${Number(draft.absoluteCap || 0).toFixed(2)}</span>
          <p className="sp-body-sm text-[#5D6886] mt-1">Lesser of rate percentage or absolute cap</p>
        </div>
        <div className="bg-white rounded-xl p-4 border border-[#DCE3F7] shadow-sm">
          <div className="flex items-center justify-between mb-2"><span className="sp-label-sm text-[#5D6886] uppercase">Quantity Tolerance</span><span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#FFF6E0] text-[#8A5A00] sp-label-sm">{Number(draft.quantityTolerance || 0) === 0 ? "Strict Policy" : "Tolerance Active"}</span></div>
          <span className="sp-financial-lg text-[#151A32] tracking-tight">{Number(draft.quantityTolerance || 0).toFixed(1)}% {Number(draft.quantityTolerance || 0) === 0 ? "Strict" : "Allowed"}</span>
          <p className="sp-body-sm text-[#5D6886] mt-1">Exact unit parity with receipt required</p>
        </div>
        <div className="bg-white rounded-xl p-4 border border-[#DCE3F7] shadow-sm">
          <div className="flex items-center justify-between mb-2"><span className="sp-label-sm text-[#5D6886] uppercase">Tax / Freight Auto-Waive</span><div className="w-8 h-8 rounded-lg bg-[#F3F2FF] flex items-center justify-center text-[#315CF6]"><Icon name="receipt_long" size={18} /></div></div>
          <span className="sp-financial-lg text-[#151A32] tracking-tight">${Number(draft.taxWaive || 0).toFixed(2)} Threshold</span>
          <p className="sp-body-sm text-[#5D6886] mt-1">Automatic line-item waiver below ceiling</p>
        </div>
      </div>

      <div className="flex items-center justify-between bg-white rounded-xl px-4 shadow-sm border border-[#DCE3F7] overflow-x-auto">
        <div className="flex items-center gap-2 py-2">
          <button type="button" onClick={onViewOrders} className="min-h-[40px] px-4 rounded-lg sp-title-sm text-[#5D6886] hover:bg-[#F3F2FF] hover:text-[#151A32] flex items-center gap-2 shrink-0"><Icon name="receipt" size={18} />All Purchase Orders ({orderCount})</button>
          <button type="button" onClick={onViewReceipts} className="min-h-[40px] px-4 rounded-lg sp-title-sm text-[#5D6886] hover:bg-[#F3F2FF] hover:text-[#151A32] flex items-center gap-2 shrink-0"><Icon name="local_shipping" size={18} />Goods Receipts Register (GRNs) ({receiptCount})</button>
          <span className="min-h-[40px] px-4 rounded-lg sp-title-sm bg-[#315CF6] text-white shadow-sm flex items-center gap-2 shrink-0"><Icon name="rule_settings" size={18} />Matching Variance Rules &amp; Tolerances<span className="w-2 h-2 rounded-full bg-[#7EF0C1] ml-1" /></span>
        </div>
        <div className="hidden xl:flex items-center gap-2 text-[#5D6886] sp-body-sm py-2 shrink-0"><Icon name="shield" size={16} />Workspace Matching Policy • 3-Way Match Active</div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 space-y-4">
          <section className="bg-white rounded-xl p-4 border border-[#DCE3F7] shadow-sm space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-[#DCE3F7]">
              <div className="flex items-center gap-2"><Icon name="price_check" size={20} className="text-[#315CF6]" /><div><h2 className="sp-title-md text-[#151A32]">Line Item Unit Price Matching</h2><p className="sp-body-sm text-[#5D6886]">Percentage rate variance and absolute dollar thresholds</p></div></div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#ECECFF] text-[#0040DB] sp-label-sm"><span className="w-1.5 h-1.5 rounded-full bg-[#315CF6]" />Active</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-[#F7F9FF] border border-[#DCE3F7] space-y-2">
                <label htmlFor="price-tolerance" className="sp-label-sm text-[#5D6886] uppercase block">Allowed Percentage Variance</label>
                <div className="flex items-center gap-2"><input id="price-tolerance" type="number" step="0.1" min={0} max={100} value={draft.priceTolerance} onChange={(e) => updateDraft({ priceTolerance: e.target.value })} className="w-24 h-10 px-3 bg-white border border-[#DCE3F7] rounded-lg sp-financial-md focus:border-[#315CF6]" /><span className="sp-title-sm text-[#151A32]">%</span></div>
                <p className="sp-body-sm text-[#5D6886]">Applied against purchase order line item rate.</p>
              </div>
              <div className="p-4 rounded-xl bg-[#F7F9FF] border border-[#DCE3F7] space-y-2">
                <label htmlFor="absolute-cap" className="sp-label-sm text-[#5D6886] uppercase block">Absolute Dollar Cap</label>
                <div className="flex items-center gap-2"><div className="relative flex items-center"><span className="absolute left-3 sp-title-sm text-[#5D6886]">$</span><input id="absolute-cap" type="number" step="10" min={0} value={draft.absoluteCap} onChange={(e) => updateDraft({ absoluteCap: e.target.value })} className="w-32 h-10 pl-7 pr-3 bg-white border border-[#DCE3F7] rounded-lg sp-financial-md focus:border-[#315CF6]" /></div><span className="sp-body-sm text-[#5D6886]">per line item</span></div>
                <p className="sp-body-sm text-[#5D6886]">Variance over cap triggers exception review.</p>
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#ECECFF] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2"><Icon name="verified" size={18} className="text-[#315CF6]" /><span className="sp-title-sm text-[#151A32]">Auto-Approve Within In-Tolerance Bounds</span></div>
              <button type="button" role="switch" aria-checked={draft.autoApprove} aria-label="Auto-approve within in-tolerance bounds" onClick={() => updateDraft({ autoApprove: !draft.autoApprove })} className={`relative w-11 h-6 rounded-full transition-colors ${draft.autoApprove ? "bg-[#315CF6]" : "bg-[#9AA5C4]"}`}><span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${draft.autoApprove ? "left-[22px]" : "left-0.5"}`} /></button>
            </div>
          </section>

          <section className="bg-white rounded-xl p-4 border border-[#DCE3F7] shadow-sm space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-[#DCE3F7]">
              <div className="flex items-center gap-2"><Icon name="inventory_2" size={20} className="text-[#315CF6]" /><div><h2 className="sp-title-md text-[#151A32]">Goods Receipt Quantity Matching</h2><p className="sp-body-sm text-[#5D6886]">Delivery verification rules and receiving parity</p></div></div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#ECECFF] text-[#0040DB] sp-label-sm"><span className="w-1.5 h-1.5 rounded-full bg-[#315CF6]" />Strict Match</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-[#F7F9FF] border border-[#DCE3F7] space-y-2">
                <label htmlFor="qty-tolerance" className="sp-label-sm text-[#5D6886] uppercase block">Under-Delivery Tolerance</label>
                <div className="flex items-center gap-2"><input id="qty-tolerance" type="number" step="0.1" min={0} max={100} value={draft.quantityTolerance} onChange={(e) => updateDraft({ quantityTolerance: e.target.value })} className="w-24 h-10 px-3 bg-white border border-[#DCE3F7] rounded-lg sp-financial-md focus:border-[#315CF6]" /><span className="sp-title-sm text-[#151A32]">%</span></div>
                <p className="sp-body-sm text-[#5D6886]">Short-shipments require vendor credit adjustment.</p>
              </div>
              <div className="p-4 rounded-xl bg-[#F7F9FF] border border-[#DCE3F7] space-y-2">
                <label htmlFor="over-delivery" className="sp-label-sm text-[#5D6886] uppercase block">Over-Delivery Threshold</label>
                <div className="flex items-center gap-2"><input id="over-delivery" type="number" step="0.5" min={0} max={100} value={draft.overDelivery} onChange={(e) => updateDraft({ overDelivery: e.target.value })} className="w-24 h-10 px-3 bg-white border border-[#DCE3F7] rounded-lg sp-financial-md focus:border-[#315CF6]" /><span className="sp-title-sm text-[#151A32]">%</span></div>
                <p className="sp-body-sm text-[#5D6886]">Over-shipment rejected without PO amendment.</p>
              </div>
            </div>
          </section>

          <section className="bg-white rounded-xl p-4 border border-[#DCE3F7] shadow-sm space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-[#DCE3F7]">
              <div className="flex items-center gap-2"><Icon name="local_shipping" size={20} className="text-[#315CF6]" /><div><h2 className="sp-title-md text-[#151A32]">Freight &amp; Incidental Surcharge Rules</h2><p className="sp-body-sm text-[#5D6886]">Pass-through allowances for handling and unbilled logistics fees</p></div></div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-[#F7F9FF] border border-[#DCE3F7] space-y-2">
                <label htmlFor="tax-waive" className="sp-label-sm text-[#5D6886] uppercase block">Tax / Freight Auto-Waive Ceiling</label>
                <div className="flex items-center gap-2"><span className="sp-title-sm text-[#5D6886]">$</span><input id="tax-waive" type="number" step="10" min={0} value={draft.taxWaive} onChange={(e) => updateDraft({ taxWaive: e.target.value })} className="w-32 h-10 px-3 bg-white border border-[#DCE3F7] rounded-lg sp-financial-md focus:border-[#315CF6]" /></div>
                <p className="sp-body-sm text-[#5D6886]">Mapped to the 3-way match tax tolerance.</p>
              </div>
              <div className="p-4 rounded-xl bg-[#F7F9FF] border border-[#DCE3F7] space-y-2">
                <label htmlFor="freight-tol" className="sp-label-sm text-[#5D6886] uppercase block">Freight Surcharge Tolerance</label>
                <div className="flex items-center gap-2"><input id="freight-tol" type="number" step="0.1" min={0} max={100} value={draft.freightSurcharge} onChange={(e) => updateDraft({ freightSurcharge: e.target.value })} className="w-24 h-10 px-3 bg-white border border-[#DCE3F7] rounded-lg sp-financial-md focus:border-[#315CF6]" /><span className="sp-title-sm text-[#151A32]">%</span></div>
                <p className="sp-body-sm text-[#5D6886]">Applied against authorized freight lines only.</p>
              </div>
            </div>
          </section>
        </div>

        <aside className="lg:col-span-4 space-y-4">
          <section className="bg-white rounded-xl p-4 border border-[#DCE3F7] shadow-sm space-y-3">
            <h2 className="sp-title-md text-[#151A32]">Test Rules on Sample Invoice</h2>
            <p className="sp-body-sm text-[#5D6886]">Local simulation only. This does not modify an invoice, approval or exception.</p>
            <div className="grid grid-cols-2 gap-3">
              <div><label htmlFor="sample-amount" className="sp-label-sm text-[#5D6886] block mb-1">Sample amount</label><input id="sample-amount" type="number" min={0} value={testAmount} onChange={(e) => setTestAmount(e.target.value)} className="w-full h-10 px-3 rounded-lg border border-[#DCE3F7] bg-white sp-body-sm" /></div>
              <div><label htmlFor="sample-qty" className="sp-label-sm text-[#5D6886] block mb-1">Sample quantity</label><input id="sample-qty" type="number" min={0} value={testQty} onChange={(e) => setTestQty(e.target.value)} className="w-full h-10 px-3 rounded-lg border border-[#DCE3F7] bg-white sp-body-sm" /></div>
            </div>
            <button type="button" onClick={testRules} className="w-full min-h-[42px] rounded-lg border border-[#DCE3F7] bg-white sp-title-sm text-[#151A32] hover:bg-[#F3F2FF] flex items-center justify-center gap-2"><Icon name="science" size={18} className="text-[#315CF6]" />Run Sample Test</button>
          </section>
          <section className="bg-white rounded-xl p-4 border border-[#DCE3F7] shadow-sm space-y-3">
            <h2 className="sp-title-md text-[#151A32]">Policy Notes</h2>
            <ul className="space-y-2 sp-body-sm text-[#5D6886]">
              <li className="flex gap-2"><Icon name="check_circle" size={16} className="text-[#0F6B4A] shrink-0 mt-0.5" />Tolerances are stored in workspace organization settings.</li>
              <li className="flex gap-2"><Icon name="check_circle" size={16} className="text-[#0F6B4A] shrink-0 mt-0.5" />Saving requires organization settings update authority and fresh financial MFA.</li>
              <li className="flex gap-2"><Icon name="info" size={16} className="text-[#5D6886] shrink-0 mt-0.5" />Rule changes apply to future matching evaluations; existing exceptions retain their recorded evidence.</li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
