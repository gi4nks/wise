import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TTLCache } from './cache';

describe('TTLCache', () => {
  let cache: TTLCache<string>;

  beforeEach(() => {
    cache = new TTLCache<string>();
  });

  it('should store and retrieve data', () => {
    cache.set('key', 'value', 1000);
    expect(cache.get('key')).toBe('value');
  });

  it('should return null if key does not exist', () => {
    expect(cache.get('non-existent')).toBeNull();
  });

  it('should return null if data has expired', () => {
    vi.useFakeTimers();
    cache.set('key', 'value', 100);
    
    vi.advanceTimersByTime(150);
    expect(cache.get('key')).toBeNull();
    
    vi.useRealTimers();
  });

  it('should invalidate specific key', () => {
    cache.set('key', 'value', 1000);
    cache.invalidate('key');
    expect(cache.get('key')).toBeNull();
  });

  it('should invalidate all keys', () => {
    cache.set('k1', 'v1', 1000);
    cache.set('k2', 'v2', 1000);
    cache.invalidateAll();
    expect(cache.get('k1')).toBeNull();
    expect(cache.get('k2')).toBeNull();
  });

  it('should evict the least recently used entry at capacity', () => {
    const bounded = new TTLCache<string>(2);
    bounded.set('a', '1', 1000);
    bounded.set('b', '2', 1000);
    expect(bounded.get('a')).toBe('1'); // 'a' becomes most recently used
    bounded.set('c', '3', 1000); // evicts 'b'
    expect(bounded.size).toBe(2);
    expect(bounded.get('b')).toBeNull();
    expect(bounded.get('a')).toBe('1');
    expect(bounded.get('c')).toBe('3');
  });

  it('should purge expired entries before evicting live ones at capacity', () => {
    vi.useFakeTimers();
    try {
      const bounded = new TTLCache<string>(2);
      bounded.set('a', '1', 100);
      bounded.set('b', '2', 1000);
      vi.advanceTimersByTime(150);
      bounded.set('c', '3', 1000);
      expect(bounded.size).toBe(2);
      expect(bounded.get('a')).toBeNull();
      expect(bounded.get('b')).toBe('2');
      expect(bounded.get('c')).toBe('3');
    } finally {
      vi.useRealTimers();
    }
  });
});
