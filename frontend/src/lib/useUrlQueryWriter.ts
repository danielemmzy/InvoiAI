"use client";

import { useCallback, useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { settleWriteQueue, writeBase } from "./urlQueryQueue";

/**
 * Serialises URL-backed screen state through one queue.
 *
 * Rapid tab switches, a debounced search landing while a tab navigation is
 * still pending, and an external navigation (back/forward, deep link) can all
 * interleave. Building every write on the newest requested query string keeps
 * a pending update from being reverted by the next one, and the committed URL
 * always wins when it moved somewhere this screen did not write.
 */
export function useUrlQueryWriter() {
  const router = useRouter();
  const pathname = usePathname() || "";
  const committed = useSearchParams().toString();
  const queueRef = useRef<string[]>([]);
  const committedRef = useRef(committed);

  useEffect(() => {
    if (committedRef.current === committed) return;
    committedRef.current = committed;
    queueRef.current = settleWriteQueue(queueRef.current, committed);
  }, [committed]);

  const write = useCallback(
    (mutate: (params: URLSearchParams) => void, mode: "push" | "replace" = "replace") => {
      const base = writeBase(queueRef.current, committedRef.current);
      const next = new URLSearchParams(base);
      mutate(next);
      const query = next.toString();
      // Nothing changed: do not queue a no-op navigation that would sit in the
      // queue waiting for a commit that never arrives.
      if (query === base) return;
      queueRef.current = [...queueRef.current, query];
      const href = query ? `${pathname}?${query}` : pathname;
      if (mode === "push") router.push(href, { scroll: false });
      else router.replace(href, { scroll: false });
    },
    [pathname, router],
  );

  return { write, committed };
}
