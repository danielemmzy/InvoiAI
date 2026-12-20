/**
 * Workspace switcher visual fixtures.
 *
 * Shapes mirror the real contract exactly —
 *   GET /workspaces -> WorkspaceSummary[]
 *     { id, name, slug, type, role, plan, currency, created_at }
 *
 * Exists only so the "Select corporate workspace" frame is reproducible. The
 * names, plans and currencies are LOCAL FIXTURE VALUES for layout comparison
 * and are not approved commercial terms.
 */

export const workspaces = [
  {
    id: "ws-1042-acme-global-operations",
    name: "Acme Global Operations GmbH",
    slug: "acme-global-operations",
    type: "business",
    role: "owner",
    plan: "Enterprise",
    currency: "EUR",
    created_at: "2025-11-02T09:00:00Z",
  },
  {
    id: "ws-2011-acme-uk-logistics",
    name: "Acme UK Logistics Ltd",
    slug: "acme-uk-logistics",
    type: "business",
    role: "approver",
    plan: "Business",
    currency: "GBP",
    created_at: "2026-01-14T09:00:00Z",
  },
  {
    id: "ws-3014-nordic-holdings",
    name: "Nordic Holdings AB",
    slug: "nordic-holdings",
    type: "business",
    role: "ap_member",
    plan: "Starter",
    currency: "SEK",
    created_at: "2026-03-08T09:00:00Z",
  },
];
