/**
 * Billing & Usage visual fixtures.
 *
 * These mirror the shape of the real contracts exactly —
 *   GET /billing/subscription -> BillingInfo
 *   GET /billing/plans        -> PlanCatalogEntry[]
 * — and exist only so a screenshot is reproducible. The amounts below are
 * LOCAL FIXTURE VALUES for layout comparison, not approved commercial pricing:
 * the product spec records final GBP/USD prices, invoice allowances and the
 * per-seat rate as unapproved, and the real page never hardcodes any of them.
 */

export const subscription = {
  plan: "business",
  usage: {
    used: 680,
    limit: 1000,
    remaining: 320,
    plan: "business",
    month: "May 2026",
    limit_reached: false,
  },
  subscription: {
    plan: "business",
    status: "active",
    current_period_end: "2026-05-30T00:00:00Z",
    cancel_at_period_end: false,
  },
};

/**
 * Enterprise-managed workspace. The deployed `GET /billing/subscription` always
 * returns a `usage` object, so the enterprise fixture keeps the counters and
 * clears the Stripe subscription row — the only billing record the contract reports.
 */
export const subscriptionEnterpriseManaged = {
  plan: "enterprise",
  // Populated on purpose: the deployed endpoint always reports counters, so the
  // "no self-serve billing record" decision must come from the plan + missing
  // subscription row, never from these numbers.
  usage: {
    used: 40,
    limit: 25000,
    remaining: 24960,
    plan: "enterprise",
    month: "May 2026",
    limit_reached: false,
  },
  subscription: null,
};

/** Allowance exhausted — exercises the limit-reached treatment. */
export const subscriptionLimitReached = {
  plan: "business",
  usage: {
    used: 1000,
    limit: 1000,
    remaining: 0,
    plan: "business",
    month: "May 2026",
    limit_reached: true,
  },
  subscription: {
    plan: "business",
    status: "active",
    current_period_end: "2026-05-30T00:00:00Z",
    // Not cancelling: the exhaustion state is captured on its own so the two
    // treatments are never mixed in one screenshot.
    cancel_at_period_end: false,
  },
};

export const plans = [
  {
    id: "free",
    display_name: "Free",
    price_monthly: 0,
    price_annual_monthly: 0,
    contact_sales: false,
    seats: 1,
    monthly_documents: 25,
    max_batch_upload: 3,
    max_accounting_integrations: 1,
    max_matching_ways: 2,
    max_business_workspaces: 0,
    export_formats: ["csv"],
    features: [],
  },
  {
    id: "starter",
    display_name: "Starter",
    price_monthly: 49,
    price_annual_monthly: 40,
    contact_sales: false,
    seats: 3,
    monthly_documents: 200,
    max_batch_upload: 10,
    max_accounting_integrations: 2,
    max_matching_ways: 2,
    max_business_workspaces: 1,
    export_formats: ["csv", "xlsx"],
    features: [],
  },
  {
    id: "pro",
    display_name: "Pro",
    price_monthly: 149,
    price_annual_monthly: 122,
    contact_sales: false,
    seats: 10,
    monthly_documents: 1000,
    max_batch_upload: 25,
    max_accounting_integrations: 2,
    max_matching_ways: 3,
    max_business_workspaces: 3,
    export_formats: ["csv", "xlsx", "pdf"],
    features: [],
  },
  {
    id: "business",
    display_name: "Business",
    price_monthly: 499,
    price_annual_monthly: 409,
    contact_sales: false,
    seats: 35,
    monthly_documents: 5000,
    max_batch_upload: 50,
    max_accounting_integrations: 5,
    max_matching_ways: 3,
    max_business_workspaces: "Unlimited",
    export_formats: ["csv", "xlsx", "pdf"],
    features: [],
  },
  {
    id: "enterprise",
    display_name: "Enterprise",
    price_monthly: 0,
    price_annual_monthly: 0,
    contact_sales: true,
    seats: "Unlimited",
    monthly_documents: "Unlimited",
    max_batch_upload: 100,
    max_accounting_integrations: 5,
    max_matching_ways: 3,
    max_business_workspaces: "Unlimited",
    export_formats: ["csv", "xlsx", "pdf"],
    features: [],
  },
];
