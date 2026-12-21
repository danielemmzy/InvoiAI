"use client";

/**
 * General Settings → Account — `/dashboard/settings/organization?section=account`
 *
 * Composition transcribed from the approved Stitch frame
 * `0026d4946a03468397458a35771f2971` ("General Settings: Account"): page header,
 * left settings sub-navigation, an Account Overview card (profile summary row
 * and a security row) and an Authentication & Session card.
 *
 * Data honesty:
 *   - The account contract (`/auth/me`) exposes the sign-in email, the user id
 *     and the plan. It has no stored display name, job title or avatar, so the
 *     name is the shell's derived display name and the avatar is the same
 *     initials monogram when no image exists.
 *   - Two-factor state is read from `/auth/mfa/factors`; the frame's "Enabled"
 *     chip is drawn only when a verified factor actually exists.
 *   - The frame's "SSO enabled via Okta · last password rotation 42 days ago"
 *     and "Chrome on macOS · New York, US" session line have no customer
 *     contract, so the copy states the real mechanism instead of the sample
 *     values.
 */

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { authApi } from "@/api/auth";
import { useAppStore } from "@/store/useAppStore";
import { displayName, displayRole } from "@/components/stitch/shellIdentity";
import { Icon } from "@/components/stitch/payments/payment-ui";
import SettingsSubNav, { SettingsPageHeader } from "@/components/stitch/settings/SettingsSubNav";
import "@/app/stitch-features.css";

const BUTTON_PRIMARY =
  "inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-lg bg-primary-container text-on-primary text-label-md font-label-md font-medium hover:bg-secondary transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-primary-container shrink-0";
const BUTTON_QUIET =
  "inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-lg text-text-secondary text-label-md font-label-md hover:bg-surface-container-low transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-primary-container shrink-0";
const FIELD_LABEL = "text-label-sm font-label-sm text-text-secondary uppercase block mb-1";

function initials(email?: string | null) {
  const name = displayName(email);
  const parts = name.split(" ").filter(Boolean);
  return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase() || "AP";
}

export default function SettingsAccountStitch() {
  const user = useAppStore((state) => state.user);
  const workspace = useAppStore((state) => state.activeWorkspace);

  const factors = useQuery({
    queryKey: ["mfa-factors"],
    queryFn: authApi.mfaFactors,
    staleTime: 60_000,
  });

  const verifiedFactors = (factors.data?.factors ?? []).filter((factor) => factor.status === "verified");
  const twoFactorEnabled = verifiedFactors.length > 0;
  const factorNames = verifiedFactors.map((factor) => factor.friendly_name || factor.type).join(", ");

  return (
    <div className="sf-frame">
      <div className="w-full bg-page-bg min-h-screen">
        <div className="p-6 max-w-7xl w-full mx-auto">
          <SettingsPageHeader
            crumbs={["Dashboard", "Settings"]}
            description="Manage your personal account preferences, organization details, and enterprise AP controls."
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <SettingsSubNav active="account" />

            <section className="col-span-12 lg:col-span-9 min-w-0 flex flex-col gap-6">
              {/* Account overview */}
              <div className="bg-surface-white border border-border-subtle rounded-2xl p-6 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-border-subtle">
                  <div>
                    <h2 className="text-title-md font-title-md text-on-surface">Account Overview</h2>
                    <p className="text-body-sm font-body-sm text-text-secondary mt-0.5">
                      Your personal profile, enterprise role, and account access details.
                    </p>
                  </div>
                  <Link href="/mfa" className={BUTTON_PRIMARY}>
                    <Icon name="manage_accounts" className="text-[18px]" />
                    <span>Manage Account</span>
                  </Link>
                </div>

                <div className="py-6 flex flex-col sm:flex-row items-start sm:items-center gap-5 border-b border-border-subtle">
                  <div
                    aria-hidden="true"
                    className="w-16 h-16 rounded-full bg-primary-container text-on-primary flex items-center justify-center text-headline-sm font-headline-sm border border-border-subtle shrink-0"
                  >
                    {initials(user?.email)}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 flex-1 w-full min-w-0">
                    <div>
                      <span className={FIELD_LABEL}>Full Name</span>
                      <p className="text-body-md font-body-md font-semibold text-on-surface break-words">
                        {displayName(user?.email)}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <span className={FIELD_LABEL}>Email Address</span>
                      <p className="text-body-md font-body-md text-on-surface [overflow-wrap:anywhere]">
                        {user?.email ?? "—"}
                      </p>
                    </div>
                    <div>
                      <span className={FIELD_LABEL}>Role</span>
                      <span className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full bg-primary-fixed text-primary text-label-sm font-label-sm">
                        <Icon name="verified_user" className="text-[14px]" />
                        <span className="capitalize">{displayRole(workspace?.role)}</span>
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-lg bg-page-bg border border-border-subtle flex items-center justify-center text-primary shrink-0">
                      <Icon name="lock" className="text-[20px]" />
                    </div>
                    <div>
                      <p className="text-title-sm font-title-sm text-on-surface">Security &amp; Password</p>
                      <p className="text-body-sm font-body-sm text-text-secondary mt-0.5">
                        Passwords are reset by email. Two-factor authentication is managed on your
                        security page.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 shrink-0">
                    <Link href="/forgot-password" className={BUTTON_QUIET}>
                      <span>Update password</span>
                      <Icon name="arrow_forward" className="text-[18px]" />
                    </Link>
                    <Link href="/mfa" className={BUTTON_QUIET}>
                      <span>Manage MFA</span>
                      <Icon name="arrow_forward" className="text-[18px]" />
                    </Link>
                  </div>
                </div>
              </div>

              {/* Authentication & session */}
              <div className="bg-surface-white border border-border-subtle rounded-2xl p-6 shadow-sm">
                <h3 className="text-title-md font-title-md text-on-surface mb-4">Authentication &amp; Session</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl bg-page-bg border border-border-subtle flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Icon
                        name="shield"
                        className={`text-[20px] ${twoFactorEnabled ? "text-success-text" : "text-warning-text"}`}
                      />
                      <div className="min-w-0">
                        <p className="text-title-sm font-title-sm text-on-surface">Two-Factor Authentication</p>
                        <p className="text-body-sm font-body-sm text-text-secondary">
                          {factors.isLoading
                            ? "Checking enrolled factors…"
                            : twoFactorEnabled
                              ? factorNames || "Authenticator enrolled"
                              : "No second factor enrolled"}
                        </p>
                      </div>
                    </div>
                    {factors.isLoading ? (
                      <span className="h-6 w-16 rounded-full bg-surface-container-low shrink-0" aria-hidden="true" />
                    ) : twoFactorEnabled ? (
                      <span className="inline-flex items-center h-6 px-2.5 rounded-full bg-success-bg text-success-text text-label-sm font-label-sm shrink-0">
                        Enabled
                      </span>
                    ) : (
                      <span className="inline-flex items-center h-6 px-2.5 rounded-full bg-warning-bg text-warning-text text-label-sm font-label-sm shrink-0">
                        Not enrolled
                      </span>
                    )}
                  </div>

                  <div className="p-4 rounded-xl bg-page-bg border border-border-subtle flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Icon name="devices" className="text-[20px] text-primary" />
                      <div className="min-w-0">
                        <p className="text-title-sm font-title-sm text-on-surface">Active Sessions</p>
                        <p className="text-body-sm font-body-sm text-text-secondary">
                          This browser session
                        </p>
                      </div>
                    </div>
                    <span className="text-label-sm font-label-sm text-text-secondary shrink-0">Current</span>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
