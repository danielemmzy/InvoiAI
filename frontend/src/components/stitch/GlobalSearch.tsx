"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * One search field for every dashboard page. Submitting routes to the Work
 * Queue with the query so results come from a real endpoint; the shell never
 * fakes a client-side search index.
 */
export function GlobalSearch({ initialQuery = "" }: { initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery);
  const router = useRouter();

  return (
    <form
      className="sk-search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        const q = query.trim();
        router.push(q ? `/dashboard/work-queue?q=${encodeURIComponent(q)}` : "/dashboard/work-queue");
      }}
    >
      <span className="sk-i">search</span>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search invoices, vendors, POs"
        aria-label="Search invoices, vendors and POs"
      />
      <span className="sk-kbd">⌘K</span>
    </form>
  );
}

export default GlobalSearch;
