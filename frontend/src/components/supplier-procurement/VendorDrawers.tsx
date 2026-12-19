"use client";

import { useEffect, useState } from "react";
import { apDashboardApi } from "@/api/ap";
import type { VendorCredit, VendorDocumentRequest } from "@/api/ap";
import { useRequestVendorDocument, useVendorDocumentRequests, useVerifyBankChange } from "@/hooks/useAP";
import { Icon, errorDetail, fmtDate, fmtDateTime, money, titleCase } from "./ui";

function DrawerFrame({
  title,
  subtitle,
  onClose,
  children,
  toolbar,
  width = 480,
  overlay = "credit",
  badge = "Server event log",
}: {
  title: string;
  subtitle?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  toolbar?: React.ReactNode;
  width?: number;
  overlay?: "credit" | "documents";
  badge?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <>
      <div
        className={`fixed inset-0 z-[80] ${overlay === "documents" ? "bg-[#151A32]/40" : "bg-[#151A32]/20"}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="fixed right-0 top-0 bottom-0 z-[81] bg-white shadow-[-8px_0_32px_rgba(16,21,45,0.16)] flex flex-col border-l border-[#DCE3F7]"
        style={{ width: `min(${width}px, 100vw)` }}
      >
        <header className="px-6 py-5 border-b border-[#DCE3F7] flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="sp-headline-sm text-[#151A32]">{title}</h2>
              <span className="inline-flex items-center px-2.5 h-6 rounded-full bg-[#F3F2FF] border border-[#DCE3F7] text-[#5D6886] sp-label-sm">{badge}</span>
            </div>
            {subtitle && <div className="sp-body-sm text-[#5D6886] tabular-nums">{subtitle}</div>}
          </div>
          <button
            type="button"
            aria-label={`Close ${title} drawer`}
            onClick={onClose}
            className="w-11 h-11 -mr-2 -mt-1 rounded-lg flex items-center justify-center text-[#5D6886] hover:bg-[#F3F2FF] hover:text-[#151A32] shrink-0"
          >
            <Icon name="close" size={22} />
          </button>
        </header>
        {toolbar}
        <div className="flex-1 overflow-y-auto">{children}</div>
      </aside>
    </>
  );
}

type CreditEvent = NonNullable<VendorCredit["events"]>[number];

function eventIcon(type: string) {
  if (type.includes("applied")) return "call_made";
  if (type.includes("cancel")) return "cancel";
  if (type.includes("verified")) return "verified";
  if (type.includes("created") || type.includes("recorded") || type.includes("issued")) return "add_circle";
  return "history";
}

function eventTone(type: string) {
  if (type.includes("applied")) return "bg-[#DDE1FF] text-[#0040DB]";
  if (type.includes("verified")) return "bg-[#EFFAF4] text-[#0F6B4A]";
  if (type.includes("cancel")) return "bg-[#FDF1F2] text-[#B4232F]";
  return "bg-[#ECECFF] text-[#0040DB]";
}

export function CreditEventsDrawer({ credit, onClose }: { credit: VendorCredit; onClose: () => void }) {
  const [events, setEvents] = useState<CreditEvent[]>(credit.events ?? []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    apDashboardApi.getVendorCreditEvents(credit.id)
      .then((rows) => { if (alive && Array.isArray(rows)) setEvents(rows as CreditEvent[]); })
      .catch((e) => { if (alive && !(credit.events?.length)) setError(errorDetail(e, "Could not load credit events.")); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [credit.id, credit.events]);

  const original = Number(credit.amount);
  const remaining = Number(credit.remaining_amount);

  return (
    <DrawerFrame
      title="Credit Events & History"
      subtitle={`${credit.credit_number || "Credit note"} · Original: ${money(original, credit.currency)} ${credit.currency} · Remaining: ${money(remaining, credit.currency)} ${credit.currency}`}
      onClose={onClose}
      badge="Server event log"
      width={480}
      overlay="credit"
    >
      <div className="flex-1 overflow-y-auto px-6 py-6">
        {loading && !events.length && <p className="sp-body-sm text-[#5D6886]" role="status">Loading credit events…</p>}
        {error && <div role="alert" className="px-3 py-2 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 text-[#B4232F] sp-body-sm">{error}</div>}
        {!loading && !events.length && !error && (
          <div className="py-10 text-center">
            <div className="w-12 h-12 mx-auto rounded-xl bg-[#F3F2FF] text-[#5D6886] flex items-center justify-center"><Icon name="history" size={24} /></div>
            <p className="sp-title-sm text-[#151A32] mt-3">No credit events recorded</p>
            <p className="sp-body-sm text-[#5D6886] mt-1">Events appear when the server records the credit, an application or a cancellation.</p>
          </div>
        )}
        {events.length > 0 && (
          <div className="relative pl-7 space-y-8 before:content-[''] before:absolute before:left-[11px] before:top-2 before:bottom-2 before:w-px before:bg-[#DCE3F7]">
            {events.map((event) => {
              const details = (event.details ?? {}) as Record<string, unknown>;
              const amount = typeof details.amount === "number" || typeof details.amount === "string" ? Number(details.amount) : null;
              const docRef = typeof details.document_id === "string" ? details.document_id : null;
              const note = typeof details.reason === "string" ? details.reason : typeof details.note === "string" ? details.note : null;
              const iconTone = eventTone(event.event_type);
              return (
                <div key={event.id} className="relative">
                  <span className={`absolute -left-7 top-0.5 w-6 h-6 rounded-full border border-[#BFCBFF] flex items-center justify-center ${iconTone}`}>
                    <Icon name={eventIcon(event.event_type)} size={14} />
                  </span>
                  <div className="bg-[#F7F9FF] border border-[#DCE3F7] rounded-xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className={`inline-flex items-center gap-1.5 px-2.5 h-6 rounded-full sp-label-sm uppercase ${iconTone}`}>
                        {titleCase(event.event_type)}
                      </span>
                      {amount !== null && Number.isFinite(amount) && (
                        <span className="sp-financial-md text-[#151A32] tabular-nums">{event.event_type.includes("applied") || event.event_type.includes("cancel") ? "-" : "+"}{money(Math.abs(amount), credit.currency)} {credit.currency}</span>
                      )}
                    </div>
                    {docRef && (
                      <p className="sp-body-md text-[#151A32]">Applied to <span className="font-semibold tabular-nums">{docRef}</span></p>
                    )}
                    {note && (
                      <p className="sp-body-sm text-[#5D6886] bg-white border border-[#DCE3F7] rounded-lg px-3 py-2">Audit note: {note}</p>
                    )}
                    <div className="flex items-center justify-between gap-3 sp-body-sm text-[#5D6886] pt-1">
                      <span className="inline-flex items-center gap-1.5">
                        <Icon name="badge" size={15} />
                        <span>{event.actor_id ? `Actor ${String(event.actor_id).slice(0, 8)}` : "System event"}</span>
                      </span>
                      <span className="tabular-nums text-right">{fmtDateTime(event.created_at)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </DrawerFrame>
  );
}

const REQUEST_LABEL: Record<string, string> = {
  w9: "W-9 / Tax Identification Form",
  bank_verification: "Bank Account Verification",
};

function requestStatusTone(status: string) {
  if (status === "verified") return "bg-[#EFFAF4] text-[#0F6B4A]";
  if (status === "pending" || status === "submitted") return "bg-[#FFF8E8] text-[#8A5A00]";
  if (status === "rejected") return "bg-[#FDF1F2] text-[#B4232F]";
  return "bg-[#F3F2FF] text-[#5D6886]";
}

const FILTER_LABELS: Record<string, string> = {
  all: "All Requests",
  pending: "Pending Verification",
  submitted: "Awaiting Verification",
  verified: "Verified",
  rejected: "Rejected",
  expired: "Expired",
};

export function VendorDocumentRequestsDrawer({ vendorId, vendorName, onClose }: { vendorId: string; vendorName?: string; onClose: () => void }) {
  const requests = useVendorDocumentRequests(vendorId);
  const requestDoc = useRequestVendorDocument();
  const verify = useVerifyBankChange();
  const [filter, setFilter] = useState("all");
  const [portalLink, setPortalLink] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [requestMenuOpen, setRequestMenuOpen] = useState(false);

  const rows = (requests.data ?? []).filter((row) => filter === "all" ? true : row.status === filter);
  const totalCount = requests.data?.length ?? 0;

  function create(type: "w9" | "bank_verification") {
    setRequestMenuOpen(false);
    setActionError(null);
    requestDoc.mutate({ vendorId, requestType: type }, {
      onSuccess: (created) => setPortalLink(`${window.location.origin}/vendor-portal/${created.token}`),
      onError: (e) => setActionError(errorDetail(e, "Could not create this request.")),
    });
  }

  return (
    <DrawerFrame
      title="Vendor Document Requests"
      subtitle={`${vendorName || vendorId}${vendorName ? ` (${vendorId.length > 16 ? vendorId.slice(0, 12) : vendorId})` : ""}`}
      onClose={onClose}
      badge={`${totalCount} request${totalCount === 1 ? "" : "s"}`}
      width={540}
      overlay="documents"
      toolbar={
        <div className="px-6 py-4 bg-[#F7F9FF] border-b border-[#DCE3F7] flex items-center justify-between gap-3 shrink-0">
          <div className="relative">
            <button
              type="button"
              disabled={requestDoc.isPending}
              onClick={() => setRequestMenuOpen((v) => !v)}
              aria-expanded={requestMenuOpen}
              className="min-h-[44px] px-4 rounded-lg bg-[#315CF6] text-white sp-label-md font-medium hover:bg-[#0040DB] inline-flex items-center gap-2 disabled:opacity-55"
            >
              <Icon name="add" size={18} /><span>+ New Document Request</span>
            </button>
            {requestMenuOpen && (
              <div className="absolute left-0 mt-1.5 w-64 bg-white border border-[#DCE3F7] rounded-xl shadow-lg py-1 z-50" role="menu" aria-label="Document request types">
                <button type="button" role="menuitem" onClick={() => create("w9")} disabled={requestDoc.isPending} className="w-full text-left px-4 min-h-[40px] sp-body-md text-[#151A32] hover:bg-[#F7F9FF] flex items-center gap-2">
                  <Icon name="description" size={18} className="text-[#5D6886]" />W-9 / Tax form
                </button>
                <button type="button" role="menuitem" onClick={() => create("bank_verification")} disabled={requestDoc.isPending} className="w-full text-left px-4 min-h-[40px] sp-body-md text-[#151A32] hover:bg-[#F7F9FF] flex items-center gap-2">
                  <Icon name="account_balance" size={18} className="text-[#5D6886]" />Bank verification
                </button>
              </div>
            )}
          </div>
          <div className="relative">
            <select
              aria-label="Filter document requests by status"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="appearance-none min-h-[44px] pl-3.5 pr-9 rounded-full bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md font-medium hover:bg-[#F3F2FF] cursor-pointer"
            >
              {Object.entries(FILTER_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <Icon name="expand_more" size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
          </div>
        </div>
      }
    >
      <div className="p-6 space-y-4 bg-[#F7F9FF]/50 min-h-full">
        {portalLink && (
          <div className="p-3 rounded-lg bg-[#EFFAF4] border border-[#0F6B4A]/20 text-[#0F6B4A] sp-body-sm break-all">
            Vendor portal link: <a className="underline font-medium" href={portalLink} target="_blank" rel="noreferrer">{portalLink}</a>
          </div>
        )}
        {actionError && <div role="alert" className="px-3 py-2 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 text-[#B4232F] sp-body-sm">{actionError}</div>}
        {requestDoc.isError && <div role="alert" className="px-3 py-2 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 text-[#B4232F] sp-body-sm">{errorDetail(requestDoc.error, "Could not create this request.")}</div>}
        {verify.isError && <div role="alert" className="px-3 py-2 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 text-[#B4232F] sp-body-sm">{errorDetail(verify.error, "Could not record the bank-change decision.")}</div>}

        {requests.isLoading && <p role="status" className="sp-body-sm text-[#5D6886]">Loading document requests…</p>}
        {requests.isError && (
          <div role="alert" className="p-4 rounded-xl bg-[#FDF1F2] border border-[#B4232F]/20 text-[#B4232F] sp-body-sm">
            {errorDetail(requests.error, "Could not load document requests.")}
            <button type="button" onClick={() => requests.refetch()} className="ml-2 underline font-medium">Retry</button>
          </div>
        )}
        {!requests.isLoading && !requests.isError && !rows.length && (
          <div className="py-10 text-center">
            <div className="w-12 h-12 mx-auto rounded-xl bg-[#F3F2FF] text-[#5D6886] flex items-center justify-center"><Icon name="folder_open" size={24} /></div>
            <p className="sp-title-sm text-[#151A32] mt-3">No document requests</p>
            <p className="sp-body-sm text-[#5D6886] mt-1">Request a W-9 or bank verification to create a vendor portal link.</p>
          </div>
        )}
        <div className="space-y-4">
          {rows.map((request: VendorDocumentRequest) => (
            <article key={request.id} className="bg-white border border-[#DCE3F7] rounded-2xl p-5 shadow-sm space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="sp-title-md text-[#151A32]">{REQUEST_LABEL[request.request_type] || titleCase(request.request_type)}</h3>
                    <span className={`inline-flex items-center px-2.5 h-6 rounded-full sp-label-sm uppercase ${requestStatusTone(request.status)}`}>{titleCase(request.status)}</span>
                  </div>
                  <p className="sp-body-sm text-[#5D6886]">
                    Requested {fmtDate(request.requested_at)}{request.submitted_at ? ` · Submitted ${fmtDate(request.submitted_at)}` : ""}{request.expires_at ? ` · Expires ${fmtDate(request.expires_at)}` : ""}
                  </p>
                </div>
                <span className="w-9 h-9 rounded-lg bg-[#F3F2FF] text-[#0040DB] flex items-center justify-center shrink-0">
                  <Icon name={request.request_type === "bank_verification" ? "account_balance" : "description"} size={19} />
                </span>
              </div>
              {request.rejection_reason && (
                <div className="p-3 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/20 sp-body-sm text-[#B4232F]">
                  Rejection reason: {request.rejection_reason}
                </div>
              )}
              {request.document_url && (
                <a href={request.document_url} target="_blank" rel="noreferrer" className="sp-body-sm text-[#0040DB] hover:underline inline-flex items-center gap-1">
                  <Icon name="description" size={16} /> Submitted document
                </a>
              )}
              {request.request_type === "bank_verification" && request.status === "submitted" && (
                <div className="pt-3 border-t border-[#DCE3F7]">
                  {rejectingId === request.id ? (
                    <div className="space-y-2">
                      <textarea aria-label="Rejection reason" className="w-full p-2.5 border border-[#BFCBFF] rounded-lg sp-body-sm" rows={2} placeholder="Why is this bank change being rejected?" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} />
                      <div className="flex gap-2">
                        <button type="button" className="min-h-[40px] px-3 rounded-lg bg-white border border-[#DCE3F7] sp-label-md" onClick={() => { setRejectingId(null); setRejectReason(""); }}>Cancel</button>
                        <button type="button" disabled={!rejectReason.trim() || verify.isPending} className="min-h-[40px] px-3 rounded-lg bg-[#B4232F] text-white sp-label-md disabled:opacity-55" onClick={() => verify.mutate({ requestId: request.id, approve: false, reason: rejectReason.trim() }, { onSuccess: () => { setRejectingId(null); setRejectReason(""); } })}>Confirm reject</button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button type="button" disabled={verify.isPending} className="min-h-[40px] px-3 rounded-lg bg-[#EFFAF4] text-[#0F6B4A] sp-label-md font-medium inline-flex items-center gap-1.5" onClick={() => verify.mutate({ requestId: request.id, approve: true })}><Icon name="check_circle" size={16} /> Verify bank change</button>
                      <button type="button" disabled={verify.isPending} className="min-h-[40px] px-3 rounded-lg bg-[#FDF1F2] text-[#B4232F] sp-label-md font-medium inline-flex items-center gap-1.5" onClick={() => setRejectingId(request.id)}><Icon name="cancel" size={16} /> Reject</button>
                    </div>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
        <p className="sp-body-sm text-[#5D6886]">W-9 and bank-change verification are the supported vendor portal request types. Unsupported document types are not offered.</p>
      </div>
    </DrawerFrame>
  );
}
