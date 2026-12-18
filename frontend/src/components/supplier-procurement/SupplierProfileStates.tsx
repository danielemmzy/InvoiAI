"use client";

import Link from "next/link";
import { Icon } from "./ui";

export function SupplierProfileLoading() {
  return (
    <main aria-busy="true" aria-label="Loading supplier profile" className="flex-1 p-6 max-w-[1440px] w-full mx-auto flex flex-col gap-6">
      <div className="flex items-center gap-2 sp-pulse">
        <div className="h-4 w-20 rounded bg-[#E5E6FF]" />
        <Icon name="chevron_right" size={16} className="text-[#BFCBFF]" />
        <div className="h-4 w-36 rounded bg-[#ECECFF]" />
      </div>

      <section className="bg-white rounded-xl border border-[#DCE3F7] p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)] sp-pulse">
        <div className="flex flex-wrap items-center justify-between gap-6">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-xl bg-[#ECECFF] shrink-0" />
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center gap-3">
                <div className="h-7 w-64 rounded-lg bg-[#E5E6FF]" />
                <div className="h-6 w-20 rounded-full bg-[#ECECFF]" />
              </div>
              <div className="flex items-center gap-4">
                <div className="h-4 w-28 rounded bg-[#F3F2FF]" />
                <div className="h-4 w-36 rounded bg-[#F3F2FF]" />
                <div className="h-4 w-24 rounded bg-[#F3F2FF]" />
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="h-11 w-28 rounded-lg bg-[#F3F2FF] border border-[#DCE3F7]" />
            <div className="h-11 w-36 rounded-lg bg-[#ECECFF]" />
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 sp-pulse">
        {[24, 28, 32, 24].map((w, i) => (
          <div key={i} className="bg-white rounded-xl border border-[#DCE3F7] p-5 shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-col gap-3">
            <div className="h-3.5 rounded bg-[#ECECFF]" style={{ width: w * 4 }} />
            <div className="h-8 w-32 rounded-lg bg-[#E5E6FF]" />
            <div className="h-3.5 w-28 rounded bg-[#F3F2FF]" />
          </div>
        ))}
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6 sp-pulse">
        <div className="lg:col-span-2 bg-white rounded-xl border border-[#DCE3F7] p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-col gap-6">
          <div className="flex items-center justify-between border-b border-[#DCE3F7] pb-4">
            <div className="h-5 w-48 rounded bg-[#E5E6FF]" />
            <div className="h-4 w-20 rounded bg-[#F3F2FF]" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-y-5 gap-x-8">
            {[44, 36, 52, 40, 48, 32].map((w, i) => (
              <div key={i} className="flex flex-col gap-2">
                <div className="h-3.5 w-24 rounded bg-[#F3F2FF]" />
                <div className="h-5 rounded bg-[#ECECFF]" style={{ width: w * 4 }} />
              </div>
            ))}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-[#DCE3F7] p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-col gap-5">
          <div className="flex items-center justify-between border-b border-[#DCE3F7] pb-4">
            <div className="h-5 w-40 rounded bg-[#E5E6FF]" />
            <div className="h-6 w-16 rounded-full bg-[#ECECFF]" />
          </div>
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center justify-between p-3 rounded-lg bg-[#F7F9FF] border border-[#DCE3F7]">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-[#ECECFF]" />
                <div className="flex flex-col gap-1.5">
                  <div className="h-4 w-28 rounded bg-[#E5E6FF]" />
                  <div className="h-3 w-20 rounded bg-[#F3F2FF]" />
                </div>
              </div>
              <div className="h-5 w-16 rounded-full bg-[#ECECFF]" />
            </div>
          ))}
        </div>
      </section>

      <section className="bg-white rounded-xl border border-[#DCE3F7] shadow-[0_1px_2px_rgba(0,0,0,0.05)] overflow-hidden sp-pulse">
        <div className="px-6 py-4 border-b border-[#DCE3F7] flex items-center justify-between">
          <div className="h-5 w-40 rounded bg-[#E5E6FF]" />
          <div className="h-4 w-24 rounded bg-[#F3F2FF]" />
        </div>
        <div className="h-10 bg-[#F7F9FF] border-b border-[#DCE3F7]" />
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-12 border-b border-[#DCE3F7] px-6 flex items-center gap-6">
            <div className="h-4 w-28 rounded bg-[#F3F2FF]" />
            <div className="h-4 w-20 rounded bg-[#ECECFF]" />
            <div className="h-4 w-24 rounded bg-[#F3F2FF]" />
            <div className="ml-auto h-4 w-24 rounded bg-[#ECECFF]" />
          </div>
        ))}
      </section>
    </main>
  );
}

export function SupplierProfileLoadFailure({ onRetry, message }: { onRetry: () => void; message?: string }) {
  return (
    <main className="flex-1 overflow-y-auto p-6 flex flex-col">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 sp-body-sm text-[#5D6886] mb-6">
        <Link className="hover:text-[#151A32] transition-colors" href="/dashboard/vendors">Suppliers</Link>
        <Icon name="chevron_right" size={16} />
        <span className="text-[#151A32] font-medium">Supplier Profile</span>
      </nav>
      <div className="flex-1 flex items-center justify-center pb-12">
        <section aria-labelledby="error-title" className="w-full max-w-[460px] bg-white border border-[#DCE3F7] rounded-2xl p-8 shadow-[0_1px_2px_rgba(16,21,45,0.06)] flex flex-col items-center text-center" role="alert">
          <div className="w-14 h-14 rounded-full bg-[#FDF1F2] text-[#B4232F] flex items-center justify-center mb-5">
            <Icon name="error" size={28} />
          </div>
          <h1 id="error-title" className="sp-headline-sm text-[#151A32] mb-2">Unable to load supplier profile</h1>
          <p className="sp-body-md text-[#5D6886] mb-7">
            {message || "An unexpected error occurred while retrieving supplier details. Please try again."}
          </p>
          <div className="flex items-center justify-center gap-3 w-full">
            <button
              type="button"
              onClick={onRetry}
              className="min-h-[44px] px-5 rounded-lg bg-[#315CF6] text-white sp-label-md font-medium hover:bg-[#294BDC] inline-flex items-center justify-center gap-2"
            >
              <Icon name="refresh" size={18} />
              <span>Retry</span>
            </button>
            <Link
              href="/dashboard/vendors"
              className="min-h-[44px] px-5 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md font-medium hover:bg-[#F3F2FF] hover:border-[#BFCBFF] inline-flex items-center justify-center"
            >
              Back to Suppliers
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}

export function SupplierProfileNotFound() {
  return (
    <main className="flex-1 overflow-y-auto bg-[#F7F9FF] p-6 flex items-center justify-center">
      <section aria-labelledby="not-found-title" className="w-full max-w-lg bg-white border border-[#DCE3F7] rounded-xl p-8 shadow-[0_1px_2px_rgba(16,21,45,0.06)] flex flex-col items-center text-center">
        <div className="w-14 h-14 rounded-xl bg-[#FDF1F2] border border-[#DCE3F7] flex items-center justify-center text-[#B4232F] mb-6">
          <Icon name="domain_disabled" size={28} />
        </div>
        <div className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full bg-[#FDF1F2] text-[#B4232F] sp-label-sm mb-3">
          <Icon name="error" size={14} />
          <span>ERROR 404</span>
        </div>
        <h1 id="not-found-title" className="sp-headline-md text-[#151A32] mb-2">Supplier not found</h1>
        <p className="sp-body-md text-[#5D6886] max-w-sm mb-8">
          This supplier record may have been removed or does not exist in your workspace.
        </p>
        <Link
          href="/dashboard/vendors"
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-6 rounded-lg bg-[#315CF6] hover:bg-[#0040DB] text-white sp-label-md transition-all"
        >
          <Icon name="arrow_back" size={18} />
          <span>Back to Suppliers</span>
        </Link>
      </section>
    </main>
  );
}

export function SupplierProfileDenied() {
  return (
    <main className="flex-1 flex flex-col p-6 bg-[#F7F9FF]">
      <div className="flex items-center gap-2 sp-body-sm text-[#5D6886] mb-6">
        <Link className="hover:text-[#0040DB] transition-colors" href="/dashboard/vendors">Suppliers</Link>
        <Icon name="chevron_right" size={16} />
        <span className="text-[#151A32] font-medium">Supplier Profile</span>
      </div>
      <div className="flex-1 flex items-center justify-center py-8">
        <section aria-labelledby="restricted-access-title" className="w-full max-w-[480px] bg-white border border-[#DCE3F7] rounded-xl p-8 shadow-[0_1px_2px_rgba(16,21,45,0.06)] flex flex-col items-center text-center">
          <div className="w-14 h-14 rounded-full bg-[#FDF1F2] text-[#B4232F] flex items-center justify-center mb-5 border border-[#B4232F]/15">
            <Icon name="lock" size={28} fill />
          </div>
          <div className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full bg-[#FDF1F2] text-[#B4232F] mb-4">
            <Icon name="gpp_maybe" size={14} />
            <span className="sp-label-sm tracking-wider">PERMISSION DENIED</span>
          </div>
          <h1 id="restricted-access-title" className="sp-headline-md text-[#151A32] mb-2">Access restricted</h1>
          <p className="sp-body-md text-[#5D6886] mb-6 leading-relaxed">
            You do not have <code className="px-1.5 py-0.5 rounded bg-[#F7F9FF] border border-[#DCE3F7] text-[#151A32] font-medium sp-body-sm">VIEW_VENDORS</code> permission to view supplier profiles.
          </p>
          <Link href="/dashboard/work-queue" className="w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-lg bg-[#315CF6] hover:bg-[#0040DB] text-white sp-label-md font-medium">
            <Icon name="arrow_back" size={18} />
            <span>Return to Work Queue</span>
          </Link>
          <div className="w-full mt-6 pt-5 border-t border-[#DCE3F7] flex items-center justify-between sp-body-sm text-[#5D6886]">
            <span>Need vendor master access?</span>
            <Link className="text-[#0040DB] hover:underline font-medium" href="/dashboard/settings/organization-access">Contact AP Admin</Link>
          </div>
        </section>
      </div>
    </main>
  );
}
