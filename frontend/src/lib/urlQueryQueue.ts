/**
 * Query-string write queue for URL-backed screen state.
 *
 * The router commits a `replace`/`push` asynchronously, so a second write that
 * builds on the committed `searchParams` it can still see in React will drop
 * the first write. Every write therefore builds on the newest string this
 * screen has already asked for, and the queue is settled only when the address
 * bar actually catches up. A committed string we never wrote means the user
 * navigated (back/forward, deep link, another screen), so the queue is
 * discarded and the address bar wins.
 */

/** Drop the writes the committed URL has caught up with, plus everything older. */
export function settleWriteQueue(queue: readonly string[], committed: string): string[] {
  const index = queue.indexOf(committed);
  if (index === -1) return [];
  return queue.slice(index + 1);
}

/** The query string a new write must build on: the newest uncommitted write, else the address bar. */
export function writeBase(queue: readonly string[], committed: string): string {
  return queue.length > 0 ? queue[queue.length - 1] : committed;
}
