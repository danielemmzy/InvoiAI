"use client";

import { useMemo, useRef, useState } from "react";

import { useVendorsList } from "@/hooks/useAP";
import { purchaseOrdersApi } from "@/api/purchase-orders";
import {
  createPurchaseOrderSubmitter,
  type PoCreateInput,
  type PoRecord,
  type PurchaseOrderSubmitter,
} from "@/lib/purchaseOrderCreateFlow";
import { validatePurchaseOrder, type PurchaseOrderFieldErrors } from "@/lib/purchaseOrderCreate";
import { useAppStore } from "@/store/useAppStore";
import { errorDetail, Icon } from "./ui";
import { ModalFrame } from "./SupplierModals";
import { BOARD_INPUT, BoardField, BoardFormGrid } from "./BoardKit";

const CURRENCIES = ["GBP", "USD", "EUR"] as const;

export function CreatePurchaseOrderModal({
  onClose,
  onCreated,
  variant = "modal",
}: {
  onClose: () => void;
  onCreated: (message: string) => void;
  /** `board` renders the PR-07 page layout; the page supplies the action bar. */
  variant?: "modal" | "board";
}) {
  const workspaceId = useAppStore((s) => s.activeWorkspace?.id) ?? "";

  const vendors = useVendorsList();
  const [poNumber, setPoNumber] = useState("");
  const [vendorId, setVendorId] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<string>("GBP");
  const [issuedDate, setIssuedDate] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<PurchaseOrderFieldErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [unresolved, setUnresolved] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkMessage, setCheckMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // One submitter per workspace, created lazily on first use: its fence is synchronous and its
  // attempt store is the workspace-scoped storage record, so close/reopen or a reload sees the
  // same attempt.
  const submitterRef = useRef<PurchaseOrderSubmitter | null>(null);
  function submitterForCurrentWorkspace(): PurchaseOrderSubmitter | null {
    if (!workspaceId) return null;
    const ws = workspaceId;
    if (!submitterRef.current || submitterRef.current.workspaceId !== ws) {
      submitterRef.current = createPurchaseOrderSubmitter({
        workspaceId: ws,
        create: (input: PoCreateInput) => purchaseOrdersApi.create(input),
        readback: (id: string) => purchaseOrdersApi.get(id),
        // Read the live store at answer time: a workspace switch while the POST is in
        // flight must not render completion in the new workspace.
        isWorkspaceCurrent: () => (useAppStore.getState().activeWorkspace?.id ?? "") === ws,
        // A→B→A returns the same workspace id, so the switch itself is tracked too.
        workspaceEpoch: () => useAppStore.getState().workspaceEpoch,
        listRegister: async (search: string) => {
          const page = await purchaseOrdersApi.list({ search, limit: 25 });
          return page.items as unknown as PoRecord[];
        },
        newId: () =>
          globalThis.crypto?.randomUUID?.() ?? `po-attempt-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        now: () => Date.now(),
      });
    }
    return submitterRef.current;
  }

  /** Event-handler only: a stored attempt survives close/reopen and reload. */
  function syncPendingState(number: string) {
    const submitter = submitterForCurrentWorkspace();
    if (!submitter) return;
    // An unreadable store is locked, never "nothing pending": the damaged record
    // could be the unresolved attempt for this very PO number.
    if (!submitter.isStoreReadable()) {
      setUnresolved(true);
      return;
    }
    setUnresolved(Boolean(number.trim() && submitter.pending(number)));
  }

  const vendorOptions = useMemo(
    () => (vendors.data ?? []).slice().sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")),
    [vendors.data],
  );

  async function submit() {
    const submitter = submitterForCurrentWorkspace();
    if (!submitter || busy) return;
    const check = validatePurchaseOrder({
      po_number: poNumber,
      amount,
      currency,
      issued_date: issuedDate || undefined,
      expiry_date: expiryDate || undefined,
    });
    setErrors(check.errors);
    setFailure(null);
    setCheckMessage(null);
    if (!check.ok) return;

    setBusy(true);
    const outcome = await submitter.submit({
      po_number: poNumber.trim(),
      vendor_id: vendorId || null,
      amount: check.amount as number,
      currency,
      description: description.trim() || null,
      issued_date: issuedDate || null,
      expiry_date: expiryDate || null,
    });
    setBusy(false);

    switch (outcome.kind) {
      case "created":
        onCreated(`${outcome.record.po_number} created and confirmed.`);
        return;
      case "refused":
        setFailure(outcome.message || "The purchase order was refused.");
        return;
      case "unresolved":
        setUnresolved(true);
        setFailure(outcome.message);
        return;
      case "blocked":
        if (outcome.reason === "unresolved_attempt") {
          setUnresolved(true);
          setFailure("An earlier attempt for this PO number is unresolved. Check the register before creating it again.");
        } else if (outcome.reason === "storage_unavailable") {
          setFailure("This browser cannot store the submission record, so creating a purchase order is disabled. Enable storage and try again.");
        } else if (outcome.reason === "attempt_store_unreadable") {
          setUnresolved(true);
          setFailure("The saved submission record is damaged, so it is unknown whether an earlier attempt reached the server. This form stays locked and will not send a second request. Check the register before creating this purchase order again.");
        } else if (outcome.reason === "workspace_changed") {
          onClose();
        }
        return;
    }
  }

  /**
   * Read-only recovery: look the PO number up in the register; never creates anything.
   *
   * The workspace and epoch are re-checked inside `recover` after the register read, so a
   * lookup that answers after a workspace switch cannot settle this attempt or report a
   * completion in another workspace.
   */
  async function checkRegister() {
    const submitter = submitterForCurrentWorkspace();
    if (!submitter || checking) return;
    if (!submitter.isStoreReadable()) {
      setCheckMessage("The saved submission record is damaged, so the register cannot settle it. This purchase order stays locked — do not create it again.");
      return;
    }
    const pending = submitter.pending(poNumber);
    if (!pending) {
      setUnresolved(false);
      return;
    }
    setChecking(true);
    setCheckMessage(null);
    try {
      const outcome = await submitter.recover(pending.poNumber);
      switch (outcome.kind) {
        case "confirmed":
          setUnresolved(false);
          onCreated(`${pending.poNumber} exists in the register and is confirmed.`);
          return;
        case "workspace_changed":
          // The answer belongs to a workspace that is no longer on screen.
          onClose();
          return;
        case "store_unreadable":
          setCheckMessage("The saved submission record is damaged, so the register cannot settle it.");
          return;
        case "none":
          setUnresolved(false);
          return;
        case "unresolved":
          setCheckMessage(outcome.message);
          return;
      }
    } catch (error) {
      setCheckMessage(errorDetail(error, "The register could not be read. The attempt stays unresolved."));
    } finally {
      setChecking(false);
    }
  }

  // ── PR-07 board layout ────────────────────────────────────────────────────
  // Same state, same validation and the same durable attempt fence as the modal.
  // The board's line-item fields that the purchase-order create contract does not
  // carry (quantity, unit price, tax, terms) are shown truthfully as unavailable
  // instead of being offered as fields that would be dropped on submit.
  if (variant === "board") {
    const readOnly = `${BOARD_INPUT} flex items-center bg-[#F4F7FC] text-[#546484]`;
    return (
      <form
        id="po-create-form"
        className="space-y-4"
        noValidate
        onBlur={() => syncPendingState(poNumber)}
        onSubmit={(event) => { event.preventDefault(); void submit(); }}
      >
        {failure ? <div role="alert" className="px-3 py-2 rounded-lg border border-[#B4232F]/30 bg-[#FDF1F2] text-[14px] text-[#B4232F]">{failure}</div> : null}
        {checkMessage ? <div role="status" className="px-3 py-2 rounded-lg border border-[#BFCBFF] bg-[#EEF2FF] text-[14px] text-[#142643]">{checkMessage}</div> : null}
        {!workspaceId ? <div role="alert" className="px-3 py-2 rounded-lg border border-[#DCE3F7] bg-[#F4F7FC] text-[14px] text-[#546484]">Open a workspace before creating a purchase order.</div> : null}

        <BoardFormGrid>
          <BoardField label="Supplier">
            <select className={BOARD_INPUT} value={vendorId} onChange={(e) => setVendorId(e.target.value)} disabled={busy} aria-label="Supplier">
              <option value="">No supplier selected</option>
              {vendorOptions.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}
            </select>
          </BoardField>
          <BoardField label="PO reference">
            <input
              className={BOARD_INPUT}
              value={poNumber}
              onChange={(e) => { setPoNumber(e.target.value); syncPendingState(e.target.value); }}
              aria-invalid={Boolean(errors.po_number)}
              aria-label="PO reference"
              maxLength={64}
              placeholder="PO-1042"
              disabled={busy}
            />
            {errors.po_number ? <span role="alert" className="block mt-1 text-[13px] text-[#B4232F]">{errors.po_number}</span> : null}
          </BoardField>

          <BoardField label="Issue date">
            <input className={BOARD_INPUT} type="date" value={issuedDate} onChange={(e) => setIssuedDate(e.target.value)} disabled={busy} aria-label="Issue date" />
          </BoardField>
          <BoardField label="Expected delivery">
            <input className={BOARD_INPUT} type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} disabled={busy} aria-label="Expected delivery" />
            {errors.expiry_date ? <span role="alert" className="block mt-1 text-[13px] text-[#B4232F]">{errors.expiry_date}</span> : null}
          </BoardField>

          <BoardField label="Currency">
            <select className={BOARD_INPUT} value={currency} onChange={(e) => setCurrency(e.target.value)} disabled={busy} aria-label="Currency">
              {CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}
            </select>
          </BoardField>
          <BoardField label="Line description">
            <input className={BOARD_INPUT} value={description} onChange={(e) => setDescription(e.target.value)} disabled={busy} aria-label="Line description" placeholder="What this purchase order covers" maxLength={200} />
          </BoardField>

          <BoardField label="Quantity">
            <div className={readOnly} title="Quantities are recorded per line on goods receipts; the create contract carries one amount.">Recorded on goods receipts</div>
          </BoardField>
          <BoardField label="Unit price">
            <div className={readOnly}>Not returned by the create contract</div>
          </BoardField>

          <BoardField label="Tax">
            <div className={readOnly}>Not returned by the create contract</div>
          </BoardField>
          <BoardField label="Total">
            <input
              className={`${BOARD_INPUT} tabular-nums`}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              inputMode="decimal"
              aria-invalid={Boolean(errors.amount)}
              aria-label="Total"
              placeholder="0.00"
              disabled={busy}
            />
            {errors.amount ? <span role="alert" className="block mt-1 text-[13px] text-[#B4232F]">{errors.amount}</span> : null}
          </BoardField>

          <BoardField label="Terms">
            <div className={readOnly}>Not returned by the create contract</div>
          </BoardField>
          <BoardField label="Notes">
            <div className={readOnly}>Carried in the line description</div>
          </BoardField>
        </BoardFormGrid>
      </form>
    );
  }

  const locked = busy || unresolved || !workspaceId;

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
            Close
          </button>
          {unresolved ? (
            <button
              type="button"
              onClick={() => void checkRegister()}
              disabled={checking}
              className="min-h-[44px] px-4 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-label-md inline-flex items-center gap-2 disabled:opacity-55"
            >
              {checking ? <Icon name="progress_activity" size={16} className="sp-spin" /> : <Icon name="search" size={16} />}
              Check register (read-only)
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void submit()}
              disabled={locked}
              className="min-h-[44px] px-5 rounded-lg bg-[#315CF6] hover:bg-[#2447D8] text-white sp-label-md inline-flex items-center gap-2 disabled:opacity-55"
            >
              {busy ? <Icon name="progress_activity" size={16} className="sp-spin" /> : <Icon name="add" size={16} />}
              {busy ? "Creating…" : "Create purchase order"}
            </button>
          )}
        </div>
      }
    >
      <form
        className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-4"
        noValidate
        onBlur={() => syncPendingState(poNumber)}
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

        {checkMessage ? (
          <div role="status" className="sm:col-span-2 rounded-lg border border-[#BFCBFF] bg-[#EEF2FF] px-3 py-2 sp-body-sm text-[#151A32]">
            {checkMessage}
          </div>
        ) : null}

        {!workspaceId ? (
          <div role="alert" className="sm:col-span-2 rounded-lg border border-[#DCE3F7] bg-[#F7F9FF] px-3 py-2 sp-body-sm text-[#5D6886]">
            Open a workspace before creating a purchase order.
          </div>
        ) : null}

        <label className="flex flex-col gap-1.5 sm:col-span-1">
          <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">PO number *</span>
          <input
            value={poNumber}
            onChange={(e) => {
              setPoNumber(e.target.value);
              syncPendingState(e.target.value);
            }}
            aria-invalid={Boolean(errors.po_number)}
            aria-describedby={errors.po_number ? "po-number-error" : undefined}
            maxLength={64}
            placeholder="PO-1042"
            disabled={busy}
            className="h-11 px-3 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-body-md focus:border-[#315CF6] disabled:bg-[#F7F9FF]"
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
            disabled={busy}
            className="h-11 px-3 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-body-md focus:border-[#315CF6] disabled:bg-[#F7F9FF]"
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
            disabled={busy}
            className="h-11 px-3 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-body-md tabular-nums focus:border-[#315CF6] disabled:bg-[#F7F9FF]"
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
            disabled={busy}
            className="h-11 px-3 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-body-md focus:border-[#315CF6] disabled:bg-[#F7F9FF]"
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
            disabled={busy}
            className="h-11 px-3 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-body-md disabled:bg-[#F7F9FF]"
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
            disabled={busy}
            className="h-11 px-3 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-body-md disabled:bg-[#F7F9FF]"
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
            disabled={busy}
            placeholder="What this purchase order covers"
            className="px-3 py-2 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-body-md focus:border-[#315CF6] disabled:bg-[#F7F9FF]"
          />
        </label>
      </form>
    </ModalFrame>
  );
}
