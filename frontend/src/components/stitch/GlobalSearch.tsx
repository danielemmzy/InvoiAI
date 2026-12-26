"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { V3Icon } from "@/components/v3/icons";

/**
 * One search field for every dashboard page. Submitting routes to the Work
 * Queue with the query so results come from a real endpoint; the shell never
 * fakes a client-side search index.
 *
 * Approved geometry (board AP-01): 272×40 field, 28px icon tile, placeholder
 * "Search this company" in `--v3-fg-muted`.
 */
export function GlobalSearch({ initialQuery = "" }: { initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery);
  const router = useRouter();

  return (
    <form
      className="v3-search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        const q = query.trim();
        router.push(q ? `/dashboard/work-queue?q=${encodeURIComponent(q)}` : "/dashboard/work-queue");
      }}
    >
      <span className="v3-search-icon" aria-hidden="true">
        <V3Icon name="search" size="sm" />
      </span>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search this company"
        aria-label="Search this company"
      />
    </form>
  );
}

export default GlobalSearch;
