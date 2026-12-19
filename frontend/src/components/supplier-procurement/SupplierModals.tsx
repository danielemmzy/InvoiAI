"use client";

import { useEffect, useRef, useState } from "react";
import { Icon, errorDetail } from "./ui";
import { useCreateVendorCredit, useUpdateVendor } from "@/hooks/useAP";
import type { VendorDetail } from "@/api/ap";

function CloseButton({ onClick, label = "Close modal", disabled }: { onClick: () => void; label?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="w-11 h-11 -mr-2 -mt-2 rounded-lg flex items-center justify-center text-[#5D6886] hover:bg-[#F3F2FF] hover:text-[#151A32] transition-colors shrink-0"
    >
      <Icon name="close" size={22} />
    </button>
  );
}

export function ModalFrame({
  title,
  subtitle,
  onClose,
  children,
  footer,
  width = 540,
  labelledBy = "sp-modal-title",
  disabledClose,
}: {
  title: string;
  subtitle?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: number;
  labelledBy?: string;
  disabledClose?: boolean;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !disabledClose) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, disabledClose]);

  return (
    <div className="fixed inset-0 z-[81] flex items-center justify-center bg-[#151A32]/40 p-6 backdrop-blur-[2px] overflow-y-auto" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !disabledClose) onClose(); }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        className="w-full bg-white rounded-xl border border-[#DCE3F7] shadow-[0_22px_48px_rgba(16,21,45,0.14)] overflow-hidden my-auto"
        style={{ maxWidth: width }}
      >
        <div className="px-6 pt-6 pb-4 border-b border-[#DCE3F7] flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id={labelledBy} className="sp-headline-sm text-[#151A32]">{title}</h2>
            {subtitle && <div className="sp-body-md text-[#5D6886] tabular-nums mt-1">{subtitle}</div>}
          </div>
          <CloseButton onClick={onClose} disabled={disabledClose} />
        </div>
        {children}
        {footer}
      </div>
    </div>
  );
}

export function EditSupplierModal({ vendorId, vendor, onClose }: { vendorId: string; vendor: VendorDetail | undefined; onClose: () => void }) {
  const update = useUpdateVendor(vendorId);
  const [form, setForm] = useState({
    name: vendor?.name ?? "",
    email: vendor?.email ?? "",
    phone: vendor?.phone ?? "",
    website: vendor?.website ?? "",
    tax_id: vendor?.tax_id ?? "",
    registration_number: vendor?.registration_number ?? "",
    address_line1: vendor?.address_line1 ?? "",
    address_line2: vendor?.address_line2 ?? "",
    city: vendor?.city ?? "",
    state: vendor?.state ?? "",
    postal_code: vendor?.postal_code ?? "",
    country: vendor?.country ?? "",
    category: vendor?.category ?? "",
    industry: vendor?.industry ?? "",
    notes: vendor?.notes ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const submitted = useRef(false);

  function set<K extends keyof typeof form>(key: K, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!form.name.trim()) { setError("Supplier legal name is required."); return; }
    if (submitted.current || update.isPending) return;
    submitted.current = true;
    setError(null);
    const payload = {
      name: form.name.trim(),
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      website: form.website.trim() || null,
      tax_id: form.tax_id.trim() || null,
      registration_number: form.registration_number.trim() || null,
      address_line1: form.address_line1.trim() || null,
      address_line2: form.address_line2.trim() || null,
      city: form.city.trim() || null,
      state: form.state.trim() || null,
      postal_code: form.postal_code.trim() || null,
      country: form.country.trim() || null,
      category: form.category.trim() || null,
      industry: form.industry.trim() || null,
      notes: form.notes.trim() || null,
    };
    update.mutate(payload, {
      onSuccess: onClose,
      onError: (e) => {
        submitted.current = false;
        setError(errorDetail(e, "Could not update this supplier."));
      },
    });
  }

  const fieldClass = "w-full h-11 px-3 bg-white border border-[#BFCBFF] rounded-lg sp-body-md text-[#151A32]";
  const labelClass = "block sp-title-sm text-[#151A32] mb-1";

  return (
    <ModalFrame
      title="Edit supplier master"
      subtitle={vendor?.name || vendorId}
      onClose={onClose}
      width={720}
      labelledBy="edit-supplier-title"
      disabledClose={update.isPending}
    >
      <form onSubmit={submit}>
        <div className="p-6 space-y-5 max-h-[65vh] overflow-y-auto">
          {error && <div role="alert" className="px-3 py-2 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 text-[#B4232F] sp-body-sm">{error}</div>}
          <fieldset className="border border-[#DCE3F7] rounded-xl p-4 space-y-4">
            <legend className="px-1 sp-title-sm text-[#151A32]">Legal entity information</legend>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="md:col-span-2"><span className={labelClass}>Legal business name <span className="text-[#B4232F]">*</span></span><input required className={fieldClass} value={form.name} onChange={(e) => set("name", e.target.value)} maxLength={200} /></label>
              <label><span className={labelClass}>Tax ID / VAT</span><input className={fieldClass} value={form.tax_id} onChange={(e) => set("tax_id", e.target.value)} maxLength={100} /></label>
              <label><span className={labelClass}>Registration number</span><input className={fieldClass} value={form.registration_number} onChange={(e) => set("registration_number", e.target.value)} maxLength={100} /></label>
              <label><span className={labelClass}>Country</span><input className={fieldClass} value={form.country} onChange={(e) => set("country", e.target.value)} maxLength={100} /></label>
              <label><span className={labelClass}>City</span><input className={fieldClass} value={form.city} onChange={(e) => set("city", e.target.value)} maxLength={100} /></label>
              <label><span className={labelClass}>State / region</span><input className={fieldClass} value={form.state} onChange={(e) => set("state", e.target.value)} maxLength={100} /></label>
              <label><span className={labelClass}>Postal code</span><input className={fieldClass} value={form.postal_code} onChange={(e) => set("postal_code", e.target.value)} maxLength={40} /></label>
              <label className="md:col-span-2"><span className={labelClass}>Address line 1</span><input className={fieldClass} value={form.address_line1} onChange={(e) => set("address_line1", e.target.value)} maxLength={200} /></label>
              <label className="md:col-span-2"><span className={labelClass}>Address line 2</span><input className={fieldClass} value={form.address_line2} onChange={(e) => set("address_line2", e.target.value)} maxLength={200} /></label>
            </div>
          </fieldset>
          <fieldset className="border border-[#DCE3F7] rounded-xl p-4 space-y-4">
            <legend className="px-1 sp-title-sm text-[#151A32]">AP contact &amp; routing</legend>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label><span className={labelClass}>Billing email</span><input type="email" className={fieldClass} value={form.email} onChange={(e) => set("email", e.target.value)} maxLength={254} /></label>
              <label><span className={labelClass}>Phone</span><input className={fieldClass} value={form.phone} onChange={(e) => set("phone", e.target.value)} maxLength={60} /></label>
              <label><span className={labelClass}>Website</span><input className={fieldClass} value={form.website} onChange={(e) => set("website", e.target.value)} maxLength={300} /></label>
              <label><span className={labelClass}>Category</span><input className={fieldClass} value={form.category} onChange={(e) => set("category", e.target.value)} maxLength={100} /></label>
              <label><span className={labelClass}>Industry</span><input className={fieldClass} value={form.industry} onChange={(e) => set("industry", e.target.value)} maxLength={100} /></label>
              <label className="md:col-span-2"><span className={labelClass}>AP notes</span><textarea className="w-full p-3 bg-white border border-[#BFCBFF] rounded-lg sp-body-md text-[#151A32]" rows={3} value={form.notes} onChange={(e) => set("notes", e.target.value)} maxLength={4000} /></label>
            </div>
          </fieldset>
          <p className="sp-body-sm text-[#5D6886]">Payment terms, settlement currency and GL defaults are maintained by the approved supplier-master contract; fields not returned by the server are not invented here.</p>
        </div>
        <div className="px-6 py-4 bg-[#F7F9FF] border-t border-[#DCE3F7] flex items-center justify-end gap-3">
          <button type="button" onClick={onClose} disabled={update.isPending} className="min-h-[44px] px-5 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md font-medium hover:bg-[#F3F2FF]">Cancel</button>
          <button type="submit" disabled={update.isPending} className="min-h-[44px] px-5 rounded-lg bg-[#315CF6] text-white sp-label-md font-medium hover:bg-[#294BDC] disabled:opacity-55">{update.isPending ? "Saving…" : "Save supplier"}</button>
        </div>
      </form>
    </ModalFrame>
  );
}

export function CreditCreateModal({ vendorId, currency, onClose }: { vendorId: string; currency: string; onClose: () => void }) {
  const create = useCreateVendorCredit(vendorId);
  const [creditNumber, setCreditNumber] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [issuedAt, setIssuedAt] = useState(new Date().toISOString().slice(0, 10));
  const [expiresAt, setExpiresAt] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submitted = useRef(false);
  const numericAmount = Number(amount);
  const valid = Number.isFinite(numericAmount) && numericAmount > 0 && /^[A-Za-z]{3}$/.test(currency);
  const fieldClass = "w-full h-11 px-3 bg-white border border-[#BFCBFF] rounded-lg sp-body-md text-[#151A32]";
  const labelClass = "block sp-title-sm text-[#151A32] mb-1";

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!valid || submitted.current || create.isPending) return;
    if (expiresAt && expiresAt < new Date().toISOString().slice(0, 10)) { setError("Expiry date cannot be in the past."); return; }
    if (expiresAt && issuedAt && expiresAt < issuedAt) { setError("Expiry date cannot be before the issue date."); return; }
    submitted.current = true;
    setError(null);
    create.mutate(
      { amount: numericAmount, currency: currency.toUpperCase(), credit_number: creditNumber.trim() || undefined, reason: reason.trim() || undefined, issued_at: issuedAt || undefined, expires_at: expiresAt || undefined, notes: notes.trim() || undefined },
      { onSuccess: onClose, onError: (e) => { submitted.current = false; setError(errorDetail(e, "Could not create this vendor credit.")); } },
    );
  }

  return (
    <ModalFrame
      title="Record supplier credit"
      subtitle={`${currency} · credit memo against ${vendorId}`}
      onClose={onClose}
      labelledBy="record-credit-title"
      disabledClose={create.isPending}
      footer={
        <div className="px-6 py-4 bg-[#F7F9FF] border-t border-[#DCE3F7] flex items-center justify-end gap-3">
          <button type="button" onClick={onClose} disabled={create.isPending} className="min-h-[44px] px-5 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md font-medium hover:bg-[#F3F2FF]">Cancel</button>
          <button type="submit" form="credit-create-form" disabled={!valid || create.isPending} className="min-h-[44px] px-5 rounded-lg bg-[#315CF6] text-white sp-label-md font-medium hover:bg-[#294BDC] disabled:opacity-55">{create.isPending ? "Recording…" : "Record credit"}</button>
        </div>
      }
    >
      <form id="credit-create-form" onSubmit={submit} className="p-6 space-y-5">
        {error && <div role="alert" className="px-3 py-2 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 text-[#B4232F] sp-body-sm">{error}</div>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label><span className={labelClass}>Credit note number</span><input className={fieldClass} value={creditNumber} onChange={(e) => setCreditNumber(e.target.value)} maxLength={100} placeholder="CN-204" /></label>
          <label><span className={labelClass}>Amount ({currency}) <span className="text-[#B4232F]">*</span></span><input required type="number" inputMode="decimal" min="0.01" step="0.01" className={fieldClass} value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <label className="sm:col-span-2"><span className={labelClass}>Reason</span><input className={fieldClass} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Return, pricing adjustment…" /></label>
          <label><span className={labelClass}>Issue date</span><input type="date" className={fieldClass} value={issuedAt} onChange={(e) => setIssuedAt(e.target.value)} /></label>
          <label><span className={labelClass}>Expires on</span><input type="date" className={fieldClass} min={new Date().toISOString().slice(0, 10)} value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} /></label>
          <label className="sm:col-span-2"><span className={labelClass}>Notes</span><textarea className="w-full p-3 bg-white border border-[#BFCBFF] rounded-lg sp-body-md text-[#151A32]" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} /></label>
        </div>
        <p className="sp-body-sm text-[#5D6886]">Credits are recorded as issued; applying or cancelling them is a separate server-validated action.</p>
      </form>
    </ModalFrame>
  );
}
