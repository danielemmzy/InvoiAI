/**
 * Chart-of-accounts selection rules.
 *
 * The settings screen shows one list of GL accounts and derives its counters
 * from the same records it renders, so the counts can never disagree with the
 * table. Kept out of the component so the rules are testable without a browser.
 *
 * Rules the AP coding service relies on:
 *   - an inactive account is excluded unless the user asks to see it;
 *   - only an active *and* postable account may receive an invoice line, so
 *     "postable" always means both flags together.
 */

export type AccountRow = {
  account_code: string;
  account_name: string;
  account_type?: string | null;
  account_subtype?: string | null;
  is_active: boolean;
  is_postable: boolean;
};

export type AccountCounts = { active: number; postable: number; inactive: number };

/** Search matches the code, the name, the type or the subtype — all case-insensitive. */
export function matchesAccountSearch(account: AccountRow, search: string): boolean {
  const needle = search.trim().toLowerCase();
  if (!needle) return true;
  return `${account.account_code} ${account.account_name} ${account.account_type ?? ""} ${account.account_subtype ?? ""}`
    .toLowerCase()
    .includes(needle);
}

export function filterAccounts<T extends AccountRow>(
  accounts: readonly T[],
  options: { search?: string; showInactive?: boolean } = {},
): T[] {
  const search = options.search ?? "";
  const showInactive = options.showInactive ?? false;
  return accounts.filter((account) => {
    if (!showInactive && !account.is_active) return false;
    return matchesAccountSearch(account, search);
  });
}

export function accountCounts(accounts: readonly AccountRow[]): AccountCounts {
  const active = accounts.filter((account) => account.is_active).length;
  const postable = accounts.filter((account) => account.is_active && account.is_postable).length;
  return { active, postable, inactive: accounts.length - active };
}
