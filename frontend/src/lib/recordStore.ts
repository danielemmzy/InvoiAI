/**
 * One shared browser record store for every "unresolved write" surface.
 *
 * A financial write that the browser cannot see the answer to must not be
 * forgotten — but a per-screen copy of the same read/write/cache logic is how
 * two screens end up disagreeing about whether a write is still outstanding.
 * This module is the one mechanism:
 *
 *   - records live under one namespaced key, validated on read. A damaged,
 *     half-written or wrongly shaped blob is *not known*, never half-restored: an
 *     invalid record makes the whole store unreadable, so a caller that must
 *     fail closed cannot mistake it for "nothing is outstanding";
 *   - a write reports `true` only when it really landed. A blocked or full
 *     storage returns `false`, which the caller must treat as a refusal to
 *     dispatch — an unanswered write could not be remembered;
 *   - every read and every write reads the storage afresh, so another tab's
 *     change is seen and a write never overwrites it with a stale snapshot;
 *   - an invalid record is refused by `write` — it is not persisted;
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

  function notify(): void {
    for (const listener of listeners) listener();
  }

  /**
   * Read the store afresh. `ok` is false when the storage could not be read, the
   * blob is not an object, or any record in it is not the published shape — in
   * every one of those cases the answer is "not known", not "nothing is
   * outstanding".
   */
  function load(): { ok: boolean; records: Record<string, T>; store: RecordStorage | null } {
    const store = storageOf();
    const records: Record<string, T> = {};
    if (!store) return { ok: false, records, store };
    try {
      const raw = store.getItem(options.key);
      if (!raw) return { ok: true, records, store };
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { ok: false, records, store };
      }
      for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
        const record = options.validate(value);
        // One invalid record makes the whole blob untrustworthy: silently
        // dropping it would be a store that cannot prove what is outstanding.
        if (!record) return { ok: false, records: {}, store };
        records[id] = record;
      }
    } catch {
      return { ok: false, records: {}, store };
    }
    return { ok: true, records, store };
  }

  function writeAll(store: RecordStorage, all: Record<string, T>): boolean {
    try {
      store.setItem(options.key, JSON.stringify(all));
    } catch {
      // Quota exceeded / private mode: the record did not land.
      return false;
    }
    notify();
    return true;
  }

  return {
    read(id) {
      if (!id) return null;
      const { ok, records } = load();
      if (!ok) return null;
      return records[id] ?? null;
    },
    readAll() {
      const { records } = load();
      return records;
    },
    write(id, record) {
      if (!id) return false;
      // An invalid record is not persisted, whatever the caller meant.
      if (!options.validate(record)) return false;
      // Fresh read before the merge: another tab's record is kept, and a store
      // that cannot be read is not overwritten with a stale snapshot.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const { ok, records, store } = load();
        if (!ok || !store) return false;
        if (!writeAll(store, { ...records, [id]: record })) return false;
        // Another tab may have written between the read and this write, taking
        // the blob with it. Read it back before claiming the record landed, and
        // merge once more onto whatever is there now instead of overwriting it.
        const after = load();
        if (after.ok && after.records[id]) return true;
      }
      return false;
    },
    remove(id) {
      if (!id) return false;
      const { ok, records, store } = load();
      if (!ok || !store) return false;
      if (!(id in records)) return true; // nothing to remove
      const next = { ...records };
      delete next[id];
      return writeAll(store, next);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    readable() {
      return load().ok;
    },
  };
}
