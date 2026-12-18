/*
  A small in-memory map whose entries expire. Used for per-turn memos that a
  continuation POST of the same user turn can reuse (the Clef skill route, the
  one-credit-per-turn ledger).

  It lives in the server instance's memory and nothing else: a continuation
  that lands on a different instance, or after a restart, simply misses and
  does the work again. Every user of it must treat a miss as the always-correct
  slow path, so it is a saving and never a source of truth. Bounded in size so
  a long-lived instance cannot grow without limit.
*/
export interface TtlCache<V> {
  get(key: string): V | undefined;
  set(key: string, value: V): void;
  delete(key: string): void;
  clear(): void;
}

export function createTtlCache<V>({
  ttlMs,
  maxEntries,
  now = () => Date.now(),
}: {
  ttlMs: number;
  maxEntries: number;
  now?: () => number;
}): TtlCache<V> {
  const entries = new Map<string, { value: V; expiresAtMs: number }>();
  return {
    get(key) {
      const entry = entries.get(key);
      if (entry === undefined) return undefined;
      if (entry.expiresAtMs <= now()) {
        entries.delete(key);
        return undefined;
      }
      return entry.value;
    },
    set(key, value) {
      entries.delete(key);
      entries.set(key, { value, expiresAtMs: now() + ttlMs });
      while (entries.size > maxEntries) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey === undefined) break;
        entries.delete(oldestKey);
      }
    },
    delete(key) {
      entries.delete(key);
    },
    clear() {
      entries.clear();
    },
  };
}
