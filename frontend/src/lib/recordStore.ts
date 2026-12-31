/**
 * One shared browser record store for every "unresolved write" surface.
 *
 * A financial write that the browser cannot see the answer to must not be
 * forgotten — but a per-screen copy of the same read/write/cache logic is how
 * two screens end up disagreeing about whether a write is still outstanding.
 * This module is the one mechanism:
 *
 *   - records live under one namespaced key, validated on read, so a damaged or
 *     half-written blob is treated as "not known" and never half-restored;
 *   - a write reports `true` only when it really landed. A blocked or full
 *     storage returns `false`, which the caller must treat as a refusal to
 *     dispatch — an unanswered write could not be remembered;
 *   - the in-memory cache is bound to the storage object it was read from, so a
 *     blocked, replaced or cleared storage can never serve a stale snapshot;
 *   - subscribers are notified only after a real change.
 *
 * It stores records, not credentials: nothing here is an authentication token or
 * a permission. Callers key every record by the tenant, the user and the exact
 * record identity, and clear it only on an authoritative answer.
 */

export interface RecordStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface RecordStoreOptions<T> {
  /** The single storage key holding every record in this namespace. */
  key: string;
  /** Returns the record when the blob is the published shape, else null. */
  validate: (value: unknown) => T | null;
  /** Injected for tests; defaults to the browser's localStorage. */
  storage?: () => RecordStorage | null;
}

export interface RecordStore<T> {
  read(id: string): T | null;
  readAll(): Record<string, T>;
  /** `true` only when the record is really persisted. */
  write(id: string, record: T): boolean;
  remove(id: string): boolean;
  subscribe(listener: () => void): () => void;
  /**
   * Whether the store could actually be read. An empty store and a store that
   * could not be read look the same through `readAll`; a caller that must fail
   * closed asks this instead of treating `{}` as "nothing is outstanding".
   */
  readable(): boolean;
}

function browserLocalStorage(): RecordStorage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null; // blocked by the browser or a policy
  }
}

export function createRecordStore<T>(options: RecordStoreOptions<T>): RecordStore<T> {
  const storageOf = options.storage ?? browserLocalStorage;
  const listeners = new Set<() => void>();
  let cache: Record<string, T> | null = null;
  /** Which storage object the cache was read from; a different object means stale. */
  let cacheOwner: RecordStorage | null = null;
  let cacheValid = false;

  function notify(): void {
    for (const listener of listeners) listener();
  }

  function readAll(): Record<string, T> {
    const store = storageOf();
    if (cache && cacheValid && cacheOwner === store) return cache;
    const out: Record<string, T> = {};
    cacheOwner = store;
    cacheValid = true;
    if (!store) {
      // No storage: the store is empty, and every write will report `false`.
      cache = out;
      return out;
    }
    try {
      const raw = store.getItem(options.key);
      if (!raw) {
        cache = out;
        return out;
      }
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        // A damaged store is "nothing readable", never a silent success.
        cache = out;
        return out;
      }
      for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
        const record = options.validate(value);
        if (record) out[id] = record;
      }
    } catch {
      // Unparseable or unreadable: treat as no usable record.
    }
    cache = out;
    return out;
  }

  function writeAll(all: Record<string, T>): boolean {
    const store = storageOf();
    if (!store) {
      // Nothing was written: drop the cache so no phantom record is served.
      cacheValid = false;
      return false;
    }
    try {
      store.setItem(options.key, JSON.stringify(all));
    } catch {
      // Quota exceeded / private mode: the record did not land.
      cacheValid = false;
      return false;
    }
    cache = all;
    cacheOwner = store;
    cacheValid = true;
    notify();
    return true;
  }

  return {
    read(id) {
      if (!id) return null;
      return readAll()[id] ?? null;
    },
    readAll,
    write(id, record) {
      if (!id) return false;
      const all = { ...readAll() };
      all[id] = record;
      return writeAll(all);
    },
    remove(id) {
      if (!id) return false;
      const all = { ...readAll() };
      if (!(id in all)) return true; // nothing to remove
      delete all[id];
      return writeAll(all);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    readable() {
      const store = storageOf();
      if (!store) return false;
      try {
        const raw = store.getItem(options.key);
        if (!raw) return true;
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
        return true;
      } catch {
        return false;
      }
    },
  };
}
