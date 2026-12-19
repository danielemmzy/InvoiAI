"use client";

import Link from "next/link";
import { Icon } from "./ui";

export function PurchaseOrderLoadingState() {
  return (
    <main className="flex-1 overflow-y-auto p-6 bg-[#F7F9FF]">
      <div className="max-w-[1440px] mx-auto space-y-6 animate-pulse" role="status" aria-live="polite">
        <div className="flex items-center gap-2 sp-body-sm text-[#5D6886]">
          <Icon name="arrow_back" size={16} />
          <span>Purchase Orders &amp; Receipts</span>
          <span>/</span>
          <Icon name="sync" size={16} className="sp-spin" />
          <span>Loading purchase order details...</span>
        </div>
        <div className="bg-white rounded-xl border border-[#DCE3F7] p-6 space-y-4">
          <div className="h-7 w-56 rounded bg-[#ECECFF]" />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((i) => <div key={i} className="h-16 rounded-lg bg-[#F3F2FF]" />)}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-[#DCE3F7] overflow-hidden">
          <div className="px-6 py-4 border-b border-[#DCE3F7] flex items-center justify-between">
            <div className="h-5 w-40 rounded bg-[#ECECFF]" />
            <div className="h-4 w-20 rounded bg-[#F3F2FF]" />
          </div>
          <div className="p-6 space-y-3">
            <div className="grid grid-cols-6 gap-4 sp-label-sm text-[#5D6886] uppercase">
              <span>Line Item &amp; Description</span><span>SKU / Code</span><span>Qty Ordered</span><span>Unit Price</span><span>Line Total</span><span>Match Status</span>
            </div>
            {[0, 1, 2, 3].map((i) => <div key={i} className="h-12 rounded bg-[#F3F2FF]/70" />)}
          </div>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-xl border border-[#DCE3F7] p-6 space-y-3">
            <div className="h-5 w-40 rounded bg-[#ECECFF]" />
            <div className="grid grid-cols-4 gap-3 sp-label-sm text-[#5D6886] uppercase"><span>Receipt #</span><span>Received Date</span><span>Amount</span><span>Status</span></div>
            {[0, 1, 2].map((i) => <div key={i} className="h-10 rounded bg-[#F3F2FF]/70" />)}
          </div>
          <div className="bg-white rounded-xl border border-[#DCE3F7] p-6 space-y-3">
            <div className="h-5 w-36 rounded bg-[#ECECFF]" />
            <div className="grid grid-cols-4 gap-3 sp-label-sm text-[#5D6886] uppercase"><span>Invoice #</span><span>Invoice Date</span><span>Amount</span><span>Status</span></div>
            {[0, 1].map((i) => <div key={i} className="h-10 rounded bg-[#F3F2FF]/70" />)}
          </div>
        </div>
      </div>
    </main>
  );
}

export function PurchaseOrderNotFoundState() {
  return (
    <main className="flex-1 overflow-y-auto bg-[#F7F9FF] flex items-center justify-center p-6">
      <div className="w-full max-w-lg bg-white rounded-2xl border border-[#DCE3F7] shadow-sm p-10 text-center">
        <div className="w-14 h-14 mx-auto rounded-full bg-[#ECECFF] text-[#0040DB] flex items-center justify-center relative">
          <Icon name="inventory_2" size={28} />
          <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[#FDF1F2] text-[#B4232F] flex items-center justify-center border-2 border-white"><Icon name="error" size={14} /></span>
        </div>
        <div className="sp-label-sm text-[#5D6886] uppercase tracking-widest mt-4">Error 404</div>
        <h1 className="sp-headline-md text-[#151A32] mt-1">Purchase order not found</h1>
        <p className="sp-body-md text-[#5D6886] mt-2">This purchase order may have been removed or does not exist in your workspace.</p>
        <Link href="/dashboard/purchase-orders" className="inline-flex items-center justify-center gap-2 mt-6 min-h-[44px] px-5 rounded-lg bg-[#315CF6] hover:bg-[#0040DB] text-white sp-label-md">
          <Icon name="arrow_back" size={18} />Back to Purchase Orders
        </Link>
      </div>
    </main>
  );
}

export function PurchaseOrderDeniedState() {
  return (
    <main className="flex-1 overflow-y-auto p-6 bg-[#F7F9FF]">
      <div className="max-w-[1440px] mx-auto space-y-6">
        <div className="flex items-center gap-2 sp-body-sm text-[#5D6886]">
          <Link href="/dashboard/purchase-orders" className="hover:text-[#0040DB]">Purchase Orders &amp; Receipts</Link>
          <Icon name="chevron_right" size={14} />
          <span className="text-[#151A32] font-medium">PO-2026-08491</span>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE3F7] shadow-sm p-12 text-center">
          <div className="w-14 h-14 mx-auto rounded-full bg-[#FDF1F2] text-[#B4232F] flex items-center justify-center"><Icon name="lock" size={28} /></div>
          <div className="sp-label-sm text-[#B4232F] uppercase tracking-widest mt-4">Permission Denied</div>
          <h1 className="sp-headline-md text-[#151A32] mt-1">Access restricted</h1>
          <p className="sp-body-md text-[#5D6886] mt-2">You do not have permission to view purchase order details.</p>
          <Link href="/dashboard/work-queue" className="inline-flex items-center justify-center gap-2 mt-6 min-h-[44px] px-5 rounded-lg bg-[#315CF6] hover:bg-[#0040DB] text-white sp-label-md">
            <Icon name="arrow_back" size={18} />Return to Work Queue
          </Link>
        </div>
      </div>
    </main>
  );
}

export function PurchaseOrderLoadFailureState({ onRetry }: { onRetry: () => void }) {
  return (
    <main className="flex-1 overflow-y-auto p-6 bg-[#F7F9FF]">
      <div className="max-w-[1440px] mx-auto space-y-6">
        <div className="flex items-center gap-2 sp-body-sm text-[#5D6886]">
          <Link href="/dashboard/purchase-orders" className="hover:text-[#0040DB]">Purchase Orders &amp; Receipts</Link>
          <Icon name="chevron_right" size={14} />
          <span className="text-[#151A32] font-medium">Purchase Order</span>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE3F7] shadow-sm p-12 text-center">
          <div className="w-14 h-14 mx-auto rounded-full bg-[#FDF1F2] text-[#B4232F] flex items-center justify-center"><Icon name="cloud_off" size={28} /></div>
          <h1 className="sp-headline-md text-[#151A32] mt-4">Unable to load purchase order</h1>
          <p className="sp-body-md text-[#5D6886] mt-2">We couldn&apos;t retrieve this purchase order and its receipt evidence. Your data is safe — try again.</p>
          <button type="button" onClick={onRetry} className="inline-flex items-center justify-center gap-2 mt-6 min-h-[44px] px-5 rounded-lg bg-[#315CF6] hover:bg-[#0040DB] text-white sp-label-md"><Icon name="refresh" size={18} />Retry</button>
        </div>
      </div>
    </main>
  );
}
