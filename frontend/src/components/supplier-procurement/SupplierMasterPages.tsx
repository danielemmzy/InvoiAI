"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { VendorDetail } from "@/api/ap";
import { useBlockVendor, useCreateVendor, useUnblockVendor, useUpdateVendor, useVendorDetail } from "@/hooks/useAP";
import {
  BOARD_INPUT,
  BoardActionBar,
  BoardDangerAction,
  BoardField,
  BoardFormGrid,
  BoardPage,
  BoardPrimaryAction,
  BoardSecondaryAction,
} from "./BoardKit";
import { errorDetail, errorStatus, isDenied } from "./ui";
import { SupplierProfileDenied, SupplierProfileLoadFailure, SupplierProfileNotFound } from "./SupplierProfileStates";

type Draft = {
  name: string;
  email: string;
  phone: string;
  website: string;
  tax_id: string;
  registration_number: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
  category: string;
  industry: string;
};

const EMPTY: Draft = {
  name: "", email: "", phone: "", website: "", tax_id: "", registration_number: "",
  address_line1: "", address_line2: "", city: "", state: "", postal_code: "",
  country: "", category: "", industry: "",
};

function draftFrom(vendor: VendorDetail | undefined): Draft {
  return {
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
  };
}

function payloadOf(form: Draft) {
  const t = (v: string) => v.trim();
  return {
    name: t(form.name),
    email: t(form.email) || null,
    phone: t(form.phone) || null,
    website: t(form.website) || null,
    tax_id: t(form.tax_id) || null,
    registration_number: t(form.registration_number) || null,
    address_line1: t(form.address_line1) || null,
    address_line2: t(form.address_line2) || null,
    city: t(form.city) || null,
    state: t(form.state) || null,
    postal_code: t(form.postal_code) || null,
    country: t(form.country) || null,
    category: t(form.category) || null,
    industry: t(form.industry) || null,
  };
}

/**
 * PR-02 Create supplier — the approved board: seven two-column rows, a
 * 46px control per field and Cancel / Create supplier in the action bar.
 * Only the persisted supplier-master contract is sent; unset fields stay null.
 */
export function SupplierCreatePage() {
  const router = useRouter();
  const create = useCreateVendor();
  const [form, setForm] = useState<Draft>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  // One dispatch per submit: a slow response must not produce two suppliers.
  const submitted = useRef(false);

  function set<K extends keyof Draft>(key: K, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!form.name.trim()) { setError("Legal supplier name is required."); return; }
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setError("Enter a valid primary billing email, or leave it empty.");
      return;
    }
    if (submitted.current || create.isPending) return;
    submitted.current = true;
    setError(null);
    create.mutate(payloadOf(form), {
      onSuccess: (vendor) => {
        setCreatedId(vendor?.id ?? null);
        router.push(vendor?.id ? `/dashboard/vendors/${encodeURIComponent(vendor.id)}` : "/dashboard/vendors");
      },
      onError: (e) => {
        submitted.current = false;
        setError(errorDetail(e, "Could not create this supplier."));
      },
    });
  }

  return (
    <BoardPage
      title="Create supplier"
      subtitle="Complete the details, then review your changes."
      mobileAction={{
        label: create.isPending ? "Creating…" : "Create supplier",
        onClick: () => (document.getElementById("supplier-create-form") as HTMLFormElement | null)?.requestSubmit(),
      }}
      footer={
        <BoardActionBar>
          <BoardSecondaryAction onClick={() => router.push("/dashboard/vendors")} disabled={create.isPending}>Cancel</BoardSecondaryAction>
          <BoardPrimaryAction onClick={() => undefined} disabled={create.isPending}>
            <button type="submit" form="supplier-create-form" disabled={create.isPending} className="disabled:cursor-not-allowed">
              {create.isPending ? "Creating…" : "Create supplier"}
            </button>
          </BoardPrimaryAction>
        </BoardActionBar>
      }
    >
      <form id="supplier-create-form" onSubmit={submit} noValidate>
        {error && (
          <div role="alert" className="mb-4 px-3 py-2 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 text-[#B4232F] text-[14px]">
            {error}
          </div>
        )}
        {createdId && (
          <div role="status" className="mb-4 px-3 py-2 rounded-lg bg-[#E5F6F2] border border-[#0F6B4A]/20 text-[#0F6B4A] text-[14px]">
            Supplier created. Opening its record…
          </div>
        )}
        <BoardFormGrid>
          <BoardField label="Legal supplier name">
            <input className={BOARD_INPUT} value={form.name} onChange={(e) => set("name", e.target.value)} maxLength={200} aria-label="Legal supplier name" />
          </BoardField>
          <BoardField label="Primary billing email">
            <input className={BOARD_INPUT} type="email" placeholder="Optional" value={form.email} onChange={(e) => set("email", e.target.value)} maxLength={254} aria-label="Primary billing email" />
          </BoardField>
          <BoardField label="Country">
            <input className={BOARD_INPUT} value={form.country} onChange={(e) => set("country", e.target.value)} maxLength={100} aria-label="Country" />
          </BoardField>
          <BoardField label="Tax ID">
            <input className={BOARD_INPUT} placeholder="Optional" value={form.tax_id} onChange={(e) => set("tax_id", e.target.value)} maxLength={100} aria-label="Tax ID" />
          </BoardField>
          <BoardField label="Registration number">
            <input className={BOARD_INPUT} placeholder="Optional" value={form.registration_number} onChange={(e) => set("registration_number", e.target.value)} maxLength={100} aria-label="Registration number" />
          </BoardField>
          <BoardField label="Phone">
            <input className={BOARD_INPUT} placeholder="Optional" value={form.phone} onChange={(e) => set("phone", e.target.value)} maxLength={60} aria-label="Phone" />
          </BoardField>
          <BoardField label="Website">
            <input className={BOARD_INPUT} placeholder="Optional" value={form.website} onChange={(e) => set("website", e.target.value)} maxLength={300} aria-label="Website" />
          </BoardField>
          <BoardField label="Address line 1">
            <input className={BOARD_INPUT} placeholder="Street" value={form.address_line1} onChange={(e) => set("address_line1", e.target.value)} maxLength={200} aria-label="Address line 1" />
          </BoardField>
          <BoardField label="Address line 2">
            <input className={BOARD_INPUT} placeholder="Optional" value={form.address_line2} onChange={(e) => set("address_line2", e.target.value)} maxLength={200} aria-label="Address line 2" />
          </BoardField>
          <BoardField label="City">
            <input className={BOARD_INPUT} placeholder="City" value={form.city} onChange={(e) => set("city", e.target.value)} maxLength={100} aria-label="City" />
          </BoardField>
          <BoardField label="State / region">
            <input className={BOARD_INPUT} placeholder="Optional" value={form.state} onChange={(e) => set("state", e.target.value)} maxLength={100} aria-label="State or region" />
          </BoardField>
          <BoardField label="Postal code">
            <input className={BOARD_INPUT} placeholder="Postal code" value={form.postal_code} onChange={(e) => set("postal_code", e.target.value)} maxLength={40} aria-label="Postal code" />
          </BoardField>
          <BoardField label="Category">
            <input className={BOARD_INPUT} value={form.category} onChange={(e) => set("category", e.target.value)} maxLength={100} aria-label="Category" />
          </BoardField>
          <BoardField label="Industry">
            <input className={BOARD_INPUT} value={form.industry} onChange={(e) => set("industry", e.target.value)} maxLength={100} aria-label="Industry" />
          </BoardField>
        </BoardFormGrid>
      </form>
    </BoardPage>
  );
}

/** Combines a group of values the way the board prints it: `first / second`. */
function GroupField({
  label,
  values,
  onChange,
  placeholders,
  ariaLabels,
}: {
  label: string;
  values: string[];
  onChange: (index: number, value: string) => void;
  placeholders?: string[];
  ariaLabels?: string[];
}) {
  return (
    <label className="block">
      <span className="block text-[14px] leading-[22px] font-semibold text-[#142643]">{label}</span>
      <span className="mt-[2px] h-[46px] px-[13px] rounded-lg bg-white border border-[#CBD7E8] flex items-center gap-2 focus-within:border-[#234EDC]">
        {values.map((value, i) => (
          <span key={i} className="flex items-center gap-2 min-w-0 flex-1">
            {i > 0 && <span aria-hidden="true" className="text-[#8C99B4]">/</span>}
            <input
              className="min-w-0 flex-1 h-[42px] border-0 bg-transparent text-[15px] leading-[22px] text-[#142643] focus:outline-none placeholder:text-[#8C99B4]"
              value={value}
              placeholder={placeholders?.[i]}
              aria-label={ariaLabels?.[i] ?? `${label} ${i + 1}`}
              onChange={(e) => onChange(i, e.target.value)}
            />
          </span>
        ))}
      </span>
    </label>
  );
}

/**
 * PR-04 Edit supplier / status — the board's grouped form: legal name / billing
 * email, address / phone / website and the lifecycle status, with Cancel,
 * Block supplier and Save changes in the action bar.
 */
export function SupplierEditPage({ vendorId }: { vendorId: string }) {
  const router = useRouter();
  const detail = useVendorDetail(vendorId);
  const vendor = detail.data && typeof detail.data === "object" ? (detail.data as VendorDetail) : undefined;
  const update = useUpdateVendor(vendorId);
  const block = useBlockVendor(vendorId);
  const unblock = useUnblockVendor(vendorId);
  const [form, setForm] = useState<Draft>(EMPTY);
  const [status, setStatus] = useState<"active" | "inactive" | "blocked">("active");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const [reason, setReason] = useState("");
  const hydrated = useRef(false);
  const submitted = useRef(false);

  useEffect(() => {
    if (!vendor || hydrated.current) return;
    hydrated.current = true;
    setForm(draftFrom(vendor));
    setStatus(vendor.is_blocked || vendor.payment_hold ? "blocked" : vendor.is_active === false ? "inactive" : "active");
  }, [vendor]);

  if (detail.isLoading) {
    return <BoardPage title="Edit supplier / status" subtitle="Complete the details, then review your changes.">{null}</BoardPage>;
  }
  if (detail.isError) {
    const code = errorStatus(detail.error);
    if (isDenied(detail.error) || code === 403) return <div className="sp-root"><SupplierProfileDenied /></div>;
    if (code === 404) return <div className="sp-root"><SupplierProfileNotFound /></div>;
    return <div className="sp-root"><SupplierProfileLoadFailure onRetry={() => detail.refetch()} message={errorDetail(detail.error, "Could not load this supplier.")} /></div>;
  }
  if (!vendor) return <div className="sp-root"><SupplierProfileNotFound /></div>;

  const busy = update.isPending || block.isPending || unblock.isPending;

  function save(event: React.FormEvent) {
    event.preventDefault();
    if (!form.name.trim()) { setError("Legal supplier name is required."); return; }
    if (submitted.current || busy) return;
    submitted.current = true;
    setError(null);
    setSaved(false);
    const payload = {
      ...payloadOf(form),
      ...(status === "inactive" ? { is_active: false } : status === "active" ? { is_active: true } : {}),
    };
    update.mutate(payload, {
      onSuccess: () => { submitted.current = false; setSaved(true); },
      onError: (e) => { submitted.current = false; setError(errorDetail(e, "Could not save changes to this supplier.")); },
    });
  }

  return (
    <BoardPage
      title="Edit supplier / status"
      subtitle="Complete the details, then review your changes."
      mobileAction={{
        label: update.isPending ? "Saving…" : "Save changes",
        onClick: () => (document.getElementById("supplier-edit-form") as HTMLFormElement | null)?.requestSubmit(),
      }}
      footer={
        <BoardActionBar>
          <BoardSecondaryAction onClick={() => router.push(`/dashboard/vendors/${encodeURIComponent(vendorId)}`)} disabled={busy}>Cancel</BoardSecondaryAction>
          {status === "blocked" ? (
            <BoardDangerAction onClick={() => { unblock.mutate(); }}>Remove block</BoardDangerAction>
          ) : (
            <BoardDangerAction onClick={() => setBlockOpen(true)} disabled={busy}>Block supplier</BoardDangerAction>
          )}
          <BoardPrimaryAction onClick={() => undefined} disabled={busy}>
            <button type="submit" form="supplier-edit-form" disabled={busy} className="disabled:cursor-not-allowed">
              {update.isPending ? "Saving…" : "Save changes"}
            </button>
          </BoardPrimaryAction>
        </BoardActionBar>
      }
    >
      <form id="supplier-edit-form" onSubmit={save} noValidate>
        {error && <div role="alert" className="mb-4 px-3 py-2 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 text-[#B4232F] text-[14px]">{error}</div>}
        {saved && <div role="status" className="mb-4 px-3 py-2 rounded-lg bg-[#E5F6F2] border border-[#0F6B4A]/20 text-[#0F6B4A] text-[14px]">Supplier record updated.</div>}
        <BoardFormGrid>
          <GroupField
            label="Legal name / billing email"
            values={[form.name, form.email]}
            onChange={(i, v) => (i === 0 ? setForm((p) => ({ ...p, name: v })) : setForm((p) => ({ ...p, email: v })))}
            placeholders={["Legal supplier name", "Billing email"]}
            ariaLabels={["Legal supplier name", "Primary billing email"]}
          />
          <GroupField
            label="Address / phone / website"
            values={[form.address_line1, form.phone, form.website]}
            onChange={(i, v) => {
              if (i === 0) setForm((p) => ({ ...p, address_line1: v }));
              else if (i === 1) setForm((p) => ({ ...p, phone: v }));
              else setForm((p) => ({ ...p, website: v }));
            }}
            placeholders={["Street", "Phone", "Website"]}
            ariaLabels={["Address line 1", "Phone", "Website"]}
          />
          <BoardField label="Status">
            <select
              className={BOARD_INPUT}
              value={status}
              aria-label="Supplier status"
              onChange={(e) => setStatus(e.target.value as typeof status)}
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="blocked">Blocked</option>
            </select>
          </BoardField>
        </BoardFormGrid>
        <p className="mt-4 text-[13px] leading-[20px] text-[#546484] max-w-[760px]">
          Status reflects the supplier lifecycle record: saving sets Active or Inactive. A block is recorded as a
          blocked supplier with a reason, and is removed with Remove block.
        </p>
      </form>

      {blockOpen && (
        <div className="sp-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setBlockOpen(false); }}>
          <div role="dialog" aria-modal="true" aria-label="Block supplier" className="sp-modal w-[480px] max-w-[92vw]">
            <div className="px-5 py-4 border-b border-[#E9EEF7]">
              <h2 className="text-[16px] font-semibold text-[#142643]">Block supplier</h2>
              <p className="mt-1 text-[13px] text-[#546484]">A reason is recorded with the block on this supplier record.</p>
            </div>
            <div className="p-5 space-y-2">
              <span className="block text-[14px] font-semibold text-[#142643]">Reason</span>
              <input className={BOARD_INPUT} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} aria-label="Block reason" />
            </div>
            <div className="px-5 py-4 border-t border-[#E9EEF7] flex justify-end gap-3">
              <BoardSecondaryAction onClick={() => setBlockOpen(false)} disabled={block.isPending}>Cancel</BoardSecondaryAction>
              <BoardDangerAction
                disabled={block.isPending || !reason.trim()}
                onClick={() => {
                  if (!reason.trim()) { setError("A block reason is required."); return; }
                  block.mutate(reason.trim(), {
                    onSuccess: () => { setBlockOpen(false); setReason(""); setStatus("blocked"); },
                    onError: (e) => setError(errorDetail(e, "Could not block this supplier.")),
                  });
                }}
              >
                {block.isPending ? "Blocking…" : "Block supplier"}
              </BoardDangerAction>
            </div>
          </div>
        </div>
      )}
    </BoardPage>
  );
}
