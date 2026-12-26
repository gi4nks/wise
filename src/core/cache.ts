interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

export const DEFAULT_CACHE_MAX_ENTRIES = 128;

/** Bounded LRU + TTL cache: `Map` insertion order tracks least-/most-recently used. */
export class TTLCache<T> {
  private store = new Map<string, CacheEntry<T>>();
  private readonly maxEntries: number;

  constructor(maxEntries = DEFAULT_CACHE_MAX_ENTRIES) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  get size(): number {
    return this.store.size;
  }

  get(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;

    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }

    // Refresh recency without changing the stored TTL.
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.data;
  }

  set(key: string, data: T, ttlMs: number): void {
    this.store.delete(key);
    this.store.set(key, {
      data,
      expiresAt: Date.now() + ttlMs,
    });

    // Drop expired entries before evicting live ones at capacity.
    if (this.store.size >= this.maxEntries) {
      const now = Date.now();
      for (const [oldKey, oldEntry] of this.store) {
        if (now > oldEntry.expiresAt) this.store.delete(oldKey);
      }
    }
    while (this.store.size > this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      this.store.delete(oldest);
    }
  }

  invalidate(key: string): void {
    this.store.delete(key);
  }

  invalidateAll(): void {
    this.store.clear();
  }
}

import { ModelInfo } from './types';
export const modelCache = new TTLCache<ModelInfo[]>();
