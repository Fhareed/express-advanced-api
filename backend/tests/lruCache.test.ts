/**
 * Unit tests for the custom LRU Cache implementation.
 *
 * Covers: basic get/set, TTL expiration, LRU eviction, stats tracking,
 * has() method, clear(), and destroy().
 */

import { LRUCache } from '../src/cache/LRUCache';

describe('LRUCache', () => {
    let cache: LRUCache<string>;

    beforeEach(() => {
        cache = new LRUCache<string>({
            maxSize: 3,
            ttlMs: 1_000,       // 1 second for fast tests
            gcIntervalMs: 60_000, // disable GC during tests (won't fire)
        });
    });

    afterEach(() => {
        cache.destroy();
    });

    // ── Basic get/set ────────────────────────────

    describe('get / set', () => {
        it('should return undefined for a key that does not exist', () => {
            expect(cache.get('nonexistent')).toBeUndefined();
        });

        it('should store and retrieve a value', () => {
            cache.set('a', 'alpha');
            expect(cache.get('a')).toBe('alpha');
        });

        it('should update the value when setting an existing key', () => {
            cache.set('a', 'alpha');
            cache.set('a', 'alpha-updated');
            expect(cache.get('a')).toBe('alpha-updated');
        });

        it('should handle multiple keys', () => {
            cache.set('a', 'alpha');
            cache.set('b', 'beta');
            cache.set('c', 'gamma');

            expect(cache.get('a')).toBe('alpha');
            expect(cache.get('b')).toBe('beta');
            expect(cache.get('c')).toBe('gamma');
        });
    });

    // ── LRU eviction ─────────────────────────────

    describe('LRU eviction', () => {
        it('should evict the least-recently-used entry when at capacity', () => {
            cache.set('a', 'alpha');
            cache.set('b', 'beta');
            cache.set('c', 'gamma');

            // Cache is at capacity (3). Adding 'd' should evict 'a' (LRU).
            cache.set('d', 'delta');

            expect(cache.get('a')).toBeUndefined(); // evicted
            expect(cache.get('b')).toBe('beta');
            expect(cache.get('c')).toBe('gamma');
            expect(cache.get('d')).toBe('delta');
        });

        it('should promote an accessed entry, evicting the actual LRU', () => {
            cache.set('a', 'alpha');
            cache.set('b', 'beta');
            cache.set('c', 'gamma');

            // Access 'a' — promotes it; now 'b' is the LRU
            cache.get('a');

            cache.set('d', 'delta');

            expect(cache.get('a')).toBe('alpha');  // was promoted
            expect(cache.get('b')).toBeUndefined(); // evicted (was LRU)
            expect(cache.get('d')).toBe('delta');
        });
    });

    // ── TTL expiration ───────────────────────────

    describe('TTL expiration', () => {
        it('should return undefined for an expired entry', async () => {
            cache = new LRUCache<string>({
                maxSize: 3,
                ttlMs: 50,          // 50 ms TTL
                gcIntervalMs: 60_000,
            });

            cache.set('a', 'alpha');

            // Wait for expiration
            await new Promise((r) => setTimeout(r, 80));

            expect(cache.get('a')).toBeUndefined();
        });

        it('should count an expired entry access as a miss', async () => {
            cache = new LRUCache<string>({
                maxSize: 3,
                ttlMs: 50,
                gcIntervalMs: 60_000,
            });

            cache.set('a', 'alpha');
            cache.get('a'); // 1 hit

            await new Promise((r) => setTimeout(r, 80));

            cache.get('a'); // should be a miss (expired)

            const stats = cache.getStats();
            expect(stats.hits).toBe(1);
            expect(stats.misses).toBe(1);

            cache.destroy();
        });
    });

    // ── has() ────────────────────────────────────

    describe('has', () => {
        it('should return true for an existing, non-expired key', () => {
            cache.set('a', 'alpha');
            expect(cache.has('a')).toBe(true);
        });

        it('should return false for a non-existent key', () => {
            expect(cache.has('nope')).toBe(false);
        });

        it('should return false for an expired key', async () => {
            cache = new LRUCache<string>({
                maxSize: 3,
                ttlMs: 50,
                gcIntervalMs: 60_000,
            });

            cache.set('a', 'alpha');
            await new Promise((r) => setTimeout(r, 80));

            expect(cache.has('a')).toBe(false);

            cache.destroy();
        });
    });

    // ── delete() ─────────────────────────────────

    describe('delete', () => {
        it('should remove an existing entry', () => {
            cache.set('a', 'alpha');
            expect(cache.delete('a')).toBe(true);
            expect(cache.get('a')).toBeUndefined();
        });

        it('should return false when deleting a non-existent key', () => {
            expect(cache.delete('nope')).toBe(false);
        });
    });

    // ── clear() ──────────────────────────────────

    describe('clear', () => {
        it('should remove all entries and reset stats', () => {
            cache.set('a', 'alpha');
            cache.set('b', 'beta');
            cache.get('a'); // hit
            cache.get('z'); // miss

            cache.clear();

            const stats = cache.getStats();
            expect(stats.size).toBe(0);
            expect(stats.hits).toBe(0);
            expect(stats.misses).toBe(0);
            expect(cache.get('a')).toBeUndefined();
        });
    });

    // ── getStats() ───────────────────────────────

    describe('getStats', () => {
        it('should accurately track hits, misses, and size', () => {
            cache.set('a', 'alpha');
            cache.set('b', 'beta');

            cache.get('a');    // hit
            cache.get('b');    // hit
            cache.get('miss'); // miss

            const stats = cache.getStats();
            expect(stats.hits).toBe(2);
            expect(stats.misses).toBe(1);
            expect(stats.size).toBe(2);
            expect(stats.maxSize).toBe(3);
            expect(stats.ttlMs).toBe(1_000);
        });
    });
});
