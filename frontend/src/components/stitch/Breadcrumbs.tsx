"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { breadcrumbTrail } from "./breadcrumbs";

/**
 * Canonical header breadcrumb.
 *
 * The approved boards show a two-level trail: the owning module group, then the
 * current destination — `Accounts Payable / Work Queue`. The trail is derived
 * from the same navigation model the rail uses, so a route can never be
 * "current" in the rail and something else in the header.
 */
export function NavBreadcrumbs({ search }: { search?: string }) {
  const pathname = usePathname() || "/dashboard";
  const trail = breadcrumbTrail(pathname, undefined, search);

  return (
    <nav className="v3-breadcrumbs" aria-label="Breadcrumb">
      {trail.map((crumb, index) => {
        const last = index === trail.length - 1;
        return (
          <span key={`${crumb.label}-${index}`} className="v3-breadcrumbs-item">
            {index > 0 ? (
              <span className="v3-breadcrumbs-sep" aria-hidden="true">
                /
              </span>
            ) : null}
            {crumb.href && !last ? (
              <Link href={crumb.href}>{crumb.label}</Link>
            ) : (
              <span className={last ? "v3-breadcrumbs-current" : undefined} aria-current={last ? "page" : undefined}>
                {crumb.label}
              </span>
            )}
          </span>
        );
      })}
    </nav>
  );
}

export default NavBreadcrumbs;
