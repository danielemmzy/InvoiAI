"use client";

import { useEffect, useState } from "react";
import { apDashboardApi } from "@/api/ap";
import type { VendorCredit, VendorDocumentRequest } from "@/api/ap";
import { useRequestVendorDocument, useVendorDocumentRequests, useVerifyBankChange } from "@/hooks/useAP";
import { Icon, errorDetail, fmtDate, fmtDateTime, money, titleCase } from "./ui";

function DrawerFrame({ title, subtitle, onClose, children, width = 480 }: { title: string; subtitle?: React.ReactNode; onClose: () => void; children: React.ReactNode; width?: number }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <>
      <div className="fixed inset-0 z-[80] bg-[#151A32]/30 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <aside role="dialog" aria-modal="true" aria-label={title} className="fixed right-0 top-0 bottom-0 z-[81] bg-white shadow-[-8px_0_32px_rgba(16,21,45,0.16)] flex flex-col border-l border-[#DCE3F7]" style={{ width: `min(${width}px, 100vw)` }}>
        <header className="px-6 pt-6 pb-4 border-b border-[#DCE3F7] flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="sp-headline-sm text-[#151A32]">{title}</h2>
            {subtitle && <div className="sp-body-sm text-[#5D6886] mt-1">{subtitle}</div>}
          </div>
          <button type="button" aria-label="Close drawer" onClick={onClose} className="w-11 h-11 -mr-2 -mt-2 rounded-lg flex items-center justify-center text-[#5D6886] hover:bg-[#F3F2FF] hover:text-[#151A32]">
            <Icon name="close" size={22} />
          </button>
        </header>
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
  if (type.includes("created") || type.includes("recorded")) return "add_circle";
  return "history";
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
  const applied = Math.max(0, original - remaining);

  return (
    <DrawerFrame
      title="Credit Events & History"
      subtitle={`${credit.credit_number || "Credit note"} · Original: ${money(original, credit.currency)} · Remaining: ${money(remaining, credit.currency)}`}
      onClose={onClose}
    >
      <div className="p-6 space-y-5">
        <div className="grid grid-cols-3 gap-3">
          <div className="p-3 rounded-lg bg-[#F7F9FF] border border-[#DCE3F7]">
            <div className="sp-label-sm uppercase text-[#5D6886]">Original</div>
            <div className="sp-title-sm text-[#151A32] tabular-nums mt-1">{money(original, credit.currency)}</div>
          </div>
          <div className="p-3 rounded-lg bg-[#F7F9FF] border border-[#DCE3F7]">
            <div className="sp-label-sm uppercase text-[#5D6886]">Applied</div>
            <div className="sp-title-sm text-[#151A32] tabular-nums mt-1">{money(applied, credit.currency)}</div>
          </div>
          <div className="p-3 rounded-lg bg-[#F7F9FF] border border-[#DCE3F7]">
            <div className="sp-label-sm uppercase text-[#5D6886]">Remaining</div>
            <div className="sp-title-sm text-[#151A32] tabular-nums mt-1">{money(remaining, credit.currency)}</div>
          </div>
        </div>
        {loading && !events.length && <p className="sp-body-sm text-[#5D6886]" role="status">Loading credit events…</p>}
        {error && <div role="alert" className="px-3 py-2 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 text-[#B4232F] sp-body-sm">{error}</div>}
        {!loading && !events.length && !error && (
          <div className="py-10 text-center">
            <div className="w-12 h-12 mx-auto rounded-xl bg-[#F3F2FF] text-[#5D6886] flex items-center justify-center"><Icon name="history" size={24} /></div>
            <p className="sp-title-sm text-[#151A32] mt-3">No credit events recorded</p>
            <p className="sp-body-sm text-[#5D6886] mt-1">Events appear when the server records the credit, an application or a cancellation.</p>
          </div>
        )}
        <ol className="space-y-3">
          {events.map((event) => {
            const details = (event.details ?? {}) as Record<string, unknown>;
            const amount = typeof details.amount === "number" || typeof details.amount === "string" ? Number(details.amount) : null;
            const docRef = typeof details.document_id === "string" ? details.document_id : null;
            const note = typeof details.reason === "string" ? details.reason : typeof details.note === "string" ? details.note : null;
            return (
              <li key={event.id} className="p-4 rounded-xl border border-[#DCE3F7] bg-white">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-[#F3F2FF] text-[#0040DB] flex items-center justify-center shrink-0">
                    <Icon name={eventIcon(event.event_type)} size={18} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-3">
                      <span className="sp-title-sm text-[#151A32]">{titleCase(event.event_type)}</span>
                      {amount !== null && Number.isFinite(amount) && (
                        <span className="sp-title-sm text-[#151A32] tabular-nums">{event.event_type.includes("applied") ? "-" : "+"}{money(Math.abs(amount), credit.currency)}</span>
                      )}
                    </div>
                    {docRef && <p className="sp-body-sm text-[#5D6886] mt-1">Bill {docRef}</p>}
                    {note && <p className="sp-body-sm text-[#5D6886] mt-1">Audit note: {note}</p>}
                    <p className="sp-body-sm text-[#5D6886] mt-1 tabular-nums">{fmtDateTime(event.created_at)}</p>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </DrawerFrame>
  );
}

const REQUEST_LABEL: Record<string, string> = {
  w9: "W-9 / Tax Identification Form",
  bank_verification: "Bank account verification",
};

function requestStatusTone(status: string) {
  if (status === "verified") return "bg-[#EFFAF4] text-[#0F6B4A]";
  if (status === "pending" || status === "submitted") return "bg-[#FFF8E8] text-[#8A5A00]";
  if (status === "rejected") return "bg-[#FDF1F2] text-[#B4232F]";
  return "bg-[#F3F2FF] text-[#5D6886]";
}

export function VendorDocumentRequestsDrawer({ vendorId, vendorName, onClose }: { vendorId: string; vendorName?: string; onClose: () => void }) {
  const requests = useVendorDocumentRequests(vendorId);
  const requestDoc = useRequestVendorDocument();
  const verify = useVerifyBankChange();
  const [filter, setFilter] = useState("all");
  const [portalLink, setPortalLink] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);

  const rows = (requests.data ?? []).filter((row) => filter === "all" ? true : row.status === filter);

  function create(type: "w9" | "bank_verification") {
    setActionError(null);
    requestDoc.mutate({ vendorId, requestType: type }, {
      onSuccess: (created) => setPortalLink(`${window.location.origin}/vendor-portal/${created.token}`),
      onError: (e) => setActionError(errorDetail(e, "Could not create this request.")),
    });
  }

  return (
    <DrawerFrame
      title="Vendor Document Requests"
      subtitle={`${vendorName || vendorId} · ${rows.length} record${rows.length === 1 ? "" : "s"}`}
      onClose={onClose}
      width={500}
    >
      <div className="p-6 space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={requestDoc.isPending} onClick={() => create("w9")} className="min-h-[44px] px-4 rounded-lg bg-[#315CF6] text-white sp-label-md font-medium hover:bg-[#294BDC] inline-flex items-center gap-2 disabled:opacity-55">
            <Icon name="add" size={18} /> Request W-9
          </button>
          <button type="button" disabled={requestDoc.isPending} onClick={() => create("bank_verification")} className="min-h-[44px] px-4 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md font-medium hover:bg-[#F3F2FF] inline-flex items-center gap-2 disabled:opacity-55">
            <Icon name="account_balance" size={18} /> Request bank verification
          </button>
          <select aria-label="Filter document requests by status" value={filter} onChange={(e) => setFilter(e.target.value)} className="ml-auto h-11 px-3 bg-white border border-[#DCE3F7] rounded-lg sp-body-sm text-[#151A32]">
            <option value="all">All requests</option>
            <option value="pending">Pending</option>
            <option value="submitted">Submitted</option>
            <option value="verified">Verified</option>
            <option value="rejected">Rejected</option>
            <option value="expired">Expired</option>
          </select>
        </div>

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
        <div className="space-y-3">
          {rows.map((request: VendorDocumentRequest) => (
            <article key={request.id} className="p-4 rounded-xl border border-[#DCE3F7] bg-white">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="sp-title-sm text-[#151A32]">{REQUEST_LABEL[request.request_type] || titleCase(request.request_type)}</span>
                    <span className={`inline-flex items-center px-2.5 h-6 rounded-full sp-label-sm uppercase ${requestStatusTone(request.status)}`}>{titleCase(request.status)}</span>
                  </div>
                  <p className="sp-body-sm text-[#5D6886] mt-1">
                    Requested {fmtDate(request.requested_at)}{request.submitted_at ? ` · Submitted ${fmtDate(request.submitted_at)}` : ""}{request.expires_at ? ` · Expires ${fmtDate(request.expires_at)}` : ""}
                  </p>
                  {request.rejection_reason && <p className="sp-body-sm text-[#B4232F] mt-1">Rejection reason: {request.rejection_reason}</p>}
                  {request.document_url && <a href={request.document_url} target="_blank" rel="noreferrer" className="sp-body-sm text-[#0040DB] hover:underline mt-1 inline-flex items-center gap-1"><Icon name="description" size={16} /> Submitted document</a>}
                </div>
              </div>
              {request.request_type === "bank_verification" && request.status === "submitted" && (
                <div className="mt-3 pt-3 border-t border-[#DCE3F7]">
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
