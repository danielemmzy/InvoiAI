"use client";

import { useMemo, useState } from "react";

import { useVendorsList } from "@/hooks/useAP";
import { purchaseOrdersApi } from "@/api/purchase-orders";
import { useCreatePurchaseOrder } from "@/hooks/useApprovalsInsightsPO";
import { errorDetail, Icon } from "./ui";
import { ModalFrame } from "./SupplierModals";
import { validatePurchaseOrder } from "@/lib/purchaseOrderCreate";
import type { PurchaseOrderFieldErrors } from "@/lib/purchaseOrderCreate";

const CURRENCIES = ["GBP", "USD", "EUR"] as const;

export function CreatePurchaseOrderModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (message: string) => void;
}) {
  const vendors = useVendorsList();
  const create = useCreatePurchaseOrder();

  const [poNumber, setPoNumber] = useState("");
  const [vendorId, setVendorId] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<string>("GBP");
  const [issuedDate, setIssuedDate] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<PurchaseOrderFieldErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  // Once a create resolved we must not send it again: a second POST would be a second PO.
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const vendorOptions = useMemo(
    () => (vendors.data ?? []).slice().sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")),
    [vendors.data],
  );

  async function submit() {
    // Guard the window before the mutation flag lands: two quick Enters are two POSTs.
    if (submitting || create.isPending || createdId) return;
    const check = validatePurchaseOrder({
      po_number: poNumber,
      amount,
      currency,
      issued_date: issuedDate || undefined,
      expiry_date: expiryDate || undefined,
    });
    setErrors(check.errors);
    setFailure(null);
    if (!check.ok) return;
    setSubmitting(true);
    let created: Awaited<ReturnType<typeof create.mutateAsync>>;
    try {
      created = await create.mutateAsync({
        po_number: poNumber.trim(),
        vendor_id: vendorId || null,
        amount: check.amount as number,
        currency,
        description: description.trim() || null,
        issued_date: issuedDate || null,
        expiry_date: expiryDate || null,
      });
    } catch (error) {
      // A failed create is shown in place; the typed values stay so the user can fix and retry.
      setSubmitting(false);
      setFailure(errorDetail(error, "The purchase order could not be created."));
      return;
    }
    // The created record exists now. Keep the id so a retry can never mint a duplicate, then
    // re-read it: success is only reported from the readback, not from the local state change.
    setCreatedId(created.id);
    try {
      const readback = await purchaseOrdersApi.get(created.id);
      if (readback.po_number !== created.po_number) {
        setSubmitting(false);
        setFailure(`${created.po_number} was created, but the readback returned ${readback.po_number}. Refresh the register before acting.`);
        return;
      }
      setSubmitting(false);
      onCreated(`${readback.po_number} created and confirmed.`);
    } catch {
      setSubmitting(false);
      setFailure(`${created.po_number} was created, but it could not be re-read. Refresh the register before retrying — do not create it again.`);
    }
  }

  const busy = submitting || create.isPending;
  const locked = busy || Boolean(createdId);

  return (
    <ModalFrame
      title="New purchase order"
      subtitle="A purchase order records a commitment. It does not move money."
      onClose={onClose}
      width={560}
      disabledClose={busy}
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="min-h-[44px] px-4 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={locked}
            className="min-h-[44px] px-5 rounded-lg bg-[#315CF6] hover:bg-[#2447D8] text-white sp-label-md inline-flex items-center gap-2 disabled:opacity-55"
          >
            {busy ? <Icon name="progress_activity" size={16} className="sp-spin" /> : <Icon name="add" size={16} />}
            {busy ? "Creating…" : createdId ? "Created" : "Create purchase order"}
          </button>
        </div>
      }
    >
      <form
        className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {failure ? (
          <div role="alert" className="sm:col-span-2 rounded-lg border border-[#B4232F]/30 bg-[#FDF1F2] px-3 py-2 sp-body-sm text-[#B4232F]">
            {failure}
          </div>
        ) : null}

        <label className="flex flex-col gap-1.5 sm:col-span-1">
          <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">PO number *</span>
          <input
            value={poNumber}
            onChange={(e) => setPoNumber(e.target.value)}
            aria-invalid={Boolean(errors.po_number)}
            aria-describedby={errors.po_number ? "po-number-error" : undefined}
            maxLength={64}
            placeholder="PO-1042"
            className="h-11 px-3 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-body-md focus:border-[#315CF6]"
          />
          {errors.po_number ? (
            <span id="po-number-error" role="alert" className="sp-body-sm text-[#B4232F]">{errors.po_number}</span>
          ) : null}
        </label>

        <label className="flex flex-col gap-1.5 sm:col-span-1">
          <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Supplier</span>
          <select
            value={vendorId}
            onChange={(e) => setVendorId(e.target.value)}
            className="h-11 px-3 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-body-md focus:border-[#315CF6]"
          >
            <option value="">No supplier selected</option>
            {vendorOptions.map((vendor) => (
              <option key={vendor.id} value={vendor.id}>{vendor.name}</option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 sm:col-span-1">
          <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Amount *</span>
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            aria-invalid={Boolean(errors.amount)}
            aria-describedby={errors.amount ? "po-amount-error" : undefined}
            placeholder="0.00"
            className="h-11 px-3 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-body-md tabular-nums focus:border-[#315CF6]"
          />
          {errors.amount ? (
            <span id="po-amount-error" role="alert" className="sp-body-sm text-[#B4232F]">{errors.amount}</span>
          ) : null}
        </label>

        <label className="flex flex-col gap-1.5 sm:col-span-1">
          <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Currency *</span>
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
            aria-invalid={Boolean(errors.currency)}
            className="h-11 px-3 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-body-md focus:border-[#315CF6]"
          >
            {CURRENCIES.map((code) => (
              <option key={code} value={code}>{code}</option>
            ))}
          </select>
          {errors.currency ? (
            <span role="alert" className="sp-body-sm text-[#B4232F]">{errors.currency}</span>
          ) : null}
        </label>

        <label className="flex flex-col gap-1.5 sm:col-span-1">
          <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Issued date</span>
          <input
            type="date"
            value={issuedDate}
            onChange={(e) => setIssuedDate(e.target.value)}
            className="h-11 px-3 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-body-md"
          />
        </label>

        <label className="flex flex-col gap-1.5 sm:col-span-1">
          <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Expiry date</span>
          <input
            type="date"
            value={expiryDate}
            onChange={(e) => setExpiryDate(e.target.value)}
            aria-invalid={Boolean(errors.expiry_date)}
            aria-describedby={errors.expiry_date ? "po-expiry-error" : undefined}
            className="h-11 px-3 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-body-md"
          />
          {errors.expiry_date ? (
            <span id="po-expiry-error" role="alert" className="sp-body-sm text-[#B4232F]">{errors.expiry_date}</span>
          ) : null}
        </label>

        <label className="flex flex-col gap-1.5 sm:col-span-2">
          <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Description</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            placeholder="What this purchase order covers"
            className="px-3 py-2 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-body-md focus:border-[#315CF6]"
          />
        </label>
      </form>
    </ModalFrame>
  );
}
