"use client";

import Link from "next/link";
import { useQueries } from "@tanstack/react-query";
import { apApi, type APException } from "@/api/ap";
import type { HistoryItem } from "@/types";
import { useLinkedDocuments } from "@/hooks/useDocuments";
import { Icon, currencyOrNull, errorDetail, moneyIn, readableAmount, titleCase } from "./ui";

interface SupplierRisk {
  score?: number | null;
  level?: string | null;
  fraudFlags?: number | null;
  anomalyCount?: number | null;
}

function apTone(status?: string | null) {
  const value = String(status || "").toLowerCase();
  if (["paid", "approved", "ready_for_payment", "matched"].includes(value)) return "bg-[#EFFAF4] text-[#0F6B4A]";
  if (["exception", "failed", "rejected", "blocked"].includes(value)) return "bg-[#FDF1F2] text-[#B4232F]";
  if (["processing", "pending", "pending_review", "in_review"].includes(value)) return "bg-[#FFF8E8] text-[#8A5A00]";
  return "bg-[#F3F2FF] text-[#5D6886]";
}

function riskTone(level?: string | null) {
  const value = String(level || "").toLowerCase();
  if (value === "high" || value === "critical") return "bg-[#FDF1F2] text-[#B4232F]";
  if (value === "medium") return "bg-[#FFF8E8] text-[#8A5A00]";
  return "bg-[#EFFAF4] text-[#0F6B4A]";
}

export function LinkedInvoicesCard({
  purchaseOrderId,
  currency,
  risk,
  compact = false,
}: {
  purchaseOrderId: string;
  currency: string;
  risk?: SupplierRisk;
  compact?: boolean;
}) {
  const linked = useLinkedDocuments(purchaseOrderId);
  const docs: HistoryItem[] = linked.data ?? [];
  const capped = docs.slice(0, 5);

  const statusQueries = useQueries({
    queries: capped.map((doc) => ({
      queryKey: ["po-doc-ap-status", doc.id],
      queryFn: () => apApi.getStatus(doc.id),
      enabled: linked.isSuccess,
      staleTime: 30_000,
      retry: false,
    })),
  });
  const exceptionQueries = useQueries({
    queries: capped.map((doc) => ({
      queryKey: ["po-doc-exceptions", doc.id],
      queryFn: () => apApi.getExceptions(doc.id),
      enabled: linked.isSuccess,
      staleTime: 30_000,
      retry: false,
    })),
  });

  const hasRisk = Boolean(risk && (risk.level || risk.score !== undefined));

  return (
    <section className="bg-white rounded-xl border border-[#DCE3F7] shadow-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-[#DCE3F7] flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Icon name="receipt_long" size={18} className="text-[#0040DB]" />
          <h2 className="sp-title-md text-[#151A32]">Connected Invoices</h2>
          <span className="inline-flex items-center justify-center px-2 h-5 rounded-full bg-[#ECECFF] text-[#0040DB] sp-label-sm tabular-nums">{docs.length}</span>
        </div>
        {hasRisk && (
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full sp-label-sm ${riskTone(risk?.level)}`}>
            <Icon name="shield" size={13} />
            Risk {titleCase(String(risk?.level || "unknown"))}{typeof risk?.score === "number" ? ` · ${risk.score}/100` : ""}
          </span>
        )}
      </div>

      {hasRisk && (risk?.fraudFlags || risk?.anomalyCount) ? (
        <div className="px-4 py-2 bg-[#F7F9FF] border-b border-[#DCE3F7] sp-body-sm text-[#5D6886] flex items-center gap-3 flex-wrap">
          <span>Fraud flags: <strong className="text-[#151A32]">{risk?.fraudFlags ?? 0}</strong></span>
          <span>Anomalies: <strong className="text-[#151A32]">{risk?.anomalyCount ?? 0}</strong></span>
        </div>
      ) : null}

      {linked.isLoading ? (
        <div className="p-4 sp-body-sm text-[#5D6886]" role="status">Loading connected invoices…</div>
      ) : linked.isError ? (
        <div className="p-4 flex items-center justify-between gap-3">
          <span className="sp-body-sm text-[#B4232F]">{errorDetail(linked.error, "Connected invoices could not be loaded for this purchase order.")}</span>
          <button type="button" onClick={() => void linked.refetch()} className="shrink-0 px-3 py-1.5 rounded-lg bg-[#315CF6] text-white sp-label-md">Retry</button>
        </div>
      ) : !docs.length ? (
        <div className="p-4 flex items-start gap-2 sp-body-sm text-[#5D6886]">
          <Icon name="link_off" size={18} className="shrink-0 mt-0.5" />
          <span>No invoice documents are linked to this purchase order in the 100 most recent workspace documents.</span>
        </div>
      ) : (
        <div className="divide-y divide-[#DCE3F7]">
          {capped.map((doc, index) => {
            const status = statusQueries[index]?.data;
            const statusLoading = statusQueries[index]?.isLoading;
            const exceptions = (exceptionQueries[index]?.data ?? []) as APException[];
            const exceptionLoading = exceptionQueries[index]?.isLoading;
            const exceptionError = exceptionQueries[index]?.isError;
            const statusError = statusQueries[index]?.isError;
            const amount = readableAmount(doc.total_amount);
            const apStatus = status?.ap_status || (doc.document_type === "invoice" ? doc.status : doc.status);
            const matchStatus = status?.match_status;
            return (
              <article key={doc.id} className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Link href={`/dashboard/document/${encodeURIComponent(doc.id)}`} className="sp-title-sm text-[#0040DB] hover:underline truncate">
                        {doc.document_number || doc.file_name}
                      </Link>
                      <span className="sp-label-sm px-2 py-0.5 rounded-full bg-[#F3F2FF] text-[#5D6886] uppercase">{titleCase(String(doc.document_type || "document"))}</span>
                    </div>
                    <p className="sp-body-sm text-[#5D6886] truncate">{doc.vendor_name || "Vendor not assigned"}{doc.file_name && doc.document_number ? ` · ${doc.file_name}` : ""}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="sp-financial-md text-[#151A32] tabular-nums">{amount === null ? "—" : moneyIn(amount, currencyOrNull(doc.currency, currency))}</div>
                    <div className="sp-body-sm text-[#5D6886]">{doc.currency || currency}</div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {statusLoading ? (
                    <span className="sp-label-sm text-[#5D6886]">Checking AP status…</span>
                  ) : statusError ? (
                    <span className="sp-label-sm text-[#8A5A00]">AP status unavailable</span>
                  ) : (
                    <>
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full sp-label-sm ${apTone(apStatus)}`}>
                        AP: {titleCase(String(apStatus || "pending"))}
                      </span>
                      {matchStatus && (
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full sp-label-sm ${apTone(matchStatus)}`}>
                          Match: {titleCase(matchStatus)}
                        </span>
                      )}
                    </>
                  )}
                  {status?.two_way_match_passed === true && <span className="sp-label-sm text-[#0F6B4A]">2-way passed</span>}
                  {status?.three_way_match_passed === true && <span className="sp-label-sm text-[#0F6B4A]">3-way passed</span>}
                </div>

                {!compact && (
                  <div className="pt-1">
                    {exceptionLoading ? (
                      <span className="sp-body-sm text-[#5D6886]">Checking tolerance exceptions…</span>
                    ) : exceptionError ? (
                      <span className="sp-body-sm text-[#8A5A00]">Tolerance exception details unavailable for this document.</span>
                    ) : exceptions.length ? (
                      <div className="space-y-1.5">
                        {exceptions.slice(0, 3).map((exc) => (
                          <div key={exc.id} className="p-2.5 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/15 sp-body-sm text-[#B4232F]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold">{titleCase(String(exc.exception_type || "matching exception"))}</span>
                              {exc.variance !== null && exc.variance !== undefined && <span className="tabular-nums font-semibold">Variance {String(exc.variance)}</span>}
                            </div>
                            {exc.message && <p className="mt-0.5">{exc.message}</p>}
                            {(exc.expected_value !== null && exc.expected_value !== undefined) || (exc.actual_value !== null && exc.actual_value !== undefined) ? (
                              <p className="mt-0.5 text-[11px]">
                                Expected: {String(exc.expected_value ?? "—")} · Actual: {String(exc.actual_value ?? "—")}
                              </p>
                            ) : null}
                          </div>
                        ))}
                        {exceptions.length > 3 && <p className="sp-body-sm text-[#5D6886]">+{exceptions.length - 3} more open exception{exceptions.length - 3 === 1 ? "" : "s"}</p>}
                      </div>
                    ) : (
                      <span className="sp-body-sm text-[#0F6B4A]">No open matching exceptions returned.</span>
                    )}
                  </div>
                )}
              </article>
            );
          })}
          {docs.length > capped.length && (
            <p className="px-4 py-3 sp-body-sm text-[#5D6886]">Showing {capped.length} of {docs.length} linked documents. Open the invoice list for the complete set.</p>
          )}
        </div>
      )}
      <div className="px-4 py-2.5 border-t border-[#DCE3F7] bg-[#F7F9FF] sp-body-sm text-[#5D6886]">
        Linked by <span className="font-mono">purchase_order_id</span> from the 100 most recent workspace documents. A server-side PO filter is not exposed by GET /documents.
      </div>
    </section>
  );
}
