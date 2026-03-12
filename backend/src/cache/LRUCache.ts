/**
 * LRUCache — A custom Least Recently Used cache with TTL support and
 * background garbage collection.
 *
 * Data structure: Doubly-linked list backed by a Map for O(1) lookups.
 *
 * Architectural trade-offs:
 * - We chose a doubly-linked list + Map rather than a simple Map with
 *   timestamp checks because it gives us true O(1) eviction of the LRU
 *   entry when the cache reaches capacity, without needing to scan all
 *   entries.
 * - The background GC interval (default 10 s) is a trade-off between
 *   memory reclamation speed and CPU overhead. In production, this
 *   would be tunable per deployment.
 * - Stats tracking adds negligible overhead (counter increments) but
 *   provides valuable observability.
 */

// ──────────────────────────────────────────────
//  Types
// ──────────────────────────────────────────────

interface CacheNode<T> {
    key: string;
    value: T;
    createdAt: number;   // epoch ms
    prev: CacheNode<T> | null;
    next: CacheNode<T> | null;
}

export interface CacheStats {
    hits: number;
    misses: number;
    size: number;
    maxSize: number;
    ttlMs: number;
}

export interface LRUCacheOptions {
    /** Maximum number of entries the cache will hold. Default: 100 */
    maxSize?: number;
    /** Time-to-live in milliseconds for each entry. Default: 60 000 (60 s) */
    ttlMs?: number;
    /** Interval in milliseconds for background garbage collection. Default: 10 000 (10 s) */
    gcIntervalMs?: number;
}

// ──────────────────────────────────────────────
//  Implementation
// ──────────────────────────────────────────────

export class LRUCache<T = unknown> {
    private readonly maxSize: number;
    private readonly ttlMs: number;
    private readonly gcIntervalMs: number;

    /** Fast lookup map:  key → node reference */
    private readonly map: Map<string, CacheNode<T>> = new Map();

    /** Sentinel head (most-recently-used end) */
    private readonly head: CacheNode<T>;
    /** Sentinel tail (least-recently-used end) */
    private readonly tail: CacheNode<T>;

    /** Observability counters */
    private hits = 0;
    private misses = 0;

    /** Reference to the GC timer so we can clear it on destroy */
    private gcTimer: ReturnType<typeof setInterval> | null = null;

    // ── Constructor ──────────────────────────────

    constructor(options: LRUCacheOptions = {}) {
        this.maxSize = options.maxSize ?? 100;
        this.ttlMs = options.ttlMs ?? 60_000;        // 60 seconds
        this.gcIntervalMs = options.gcIntervalMs ?? 10_000; // 10 seconds

        // Sentinel nodes simplify edge-case handling in the linked list.
        // They are never removed and never hold real data.
        this.head = this.createSentinel();
        this.tail = this.createSentinel();
        this.head.next = this.tail;
        this.tail.prev = this.head;

        // Start background garbage collection
        this.startGarbageCollection();
    }

    // ── Public API ───────────────────────────────

    /**
     * Retrieve a value by key.
     * Returns `undefined` on miss or if the entry has expired (TTL).
     * On hit, the entry is promoted to the head (most-recently-used).
     */
    get(key: string): T | undefined {
        const node = this.map.get(key);

        if (!node) {
            this.misses++;
            return undefined;
        }

        // Check TTL expiration
        if (this.isExpired(node)) {
            this.removeNode(node);
            this.map.delete(key);
            this.misses++;
            return undefined;
        }

        // Promote to MRU position
        this.detach(node);
        this.attachToHead(node);

        this.hits++;
        return node.value;
    }

    /**
     * Insert or update an entry.
     * If the cache is at capacity, the LRU entry is evicted first.
     */
    set(key: string, value: T): void {
        const existing = this.map.get(key);

        if (existing) {
            // Update in place
            existing.value = value;
            existing.createdAt = Date.now();
            this.detach(existing);
            this.attachToHead(existing);
            return;
        }

        // Evict LRU entry if at capacity
        if (this.map.size >= this.maxSize) {
            this.evictLRU();
        }

        const node: CacheNode<T> = {
            key,
            value,
            createdAt: Date.now(),
            prev: null,
            next: null,
        };

        this.attachToHead(node);
        this.map.set(key, node);
    }

    /**
     * Remove a specific entry by key.
     * Returns `true` if the entry existed and was removed.
     */
    delete(key: string): boolean {
        const node = this.map.get(key);
        if (!node) return false;

        this.detach(node);
        this.map.delete(key);
        return true;
    }

    /**
     * Remove ALL entries and reset stats.
     */
    clear(): void {
        this.map.clear();
        this.head.next = this.tail;
        this.tail.prev = this.head;
        this.hits = 0;
        this.misses = 0;
    }

    /**
     * Return a snapshot of cache statistics.
     */
    getStats(): CacheStats {
        return {
            hits: this.hits,
            misses: this.misses,
            size: this.map.size,
            maxSize: this.maxSize,
            ttlMs: this.ttlMs,
        };
    }

    /**
     * Check whether a key exists and is not expired.
     */
    has(key: string): boolean {
        const node = this.map.get(key);
        if (!node) return false;
        if (this.isExpired(node)) {
            this.removeNode(node);
            this.map.delete(key);
            return false;
        }
        return true;
    }

    /**
     * Gracefully shut down the cache — stops the GC timer.
     * Always call this when the cache is no longer needed to prevent
     * the `setInterval` from keeping the process alive.
     */
    destroy(): void {
        if (this.gcTimer) {
            clearInterval(this.gcTimer);
            this.gcTimer = null;
        }
        this.clear();
    }

    // ── Linked-list helpers (private) ────────────

    private createSentinel(): CacheNode<T> {
        return { key: '__sentinel__', value: null as unknown as T, createdAt: 0, prev: null, next: null };
    }

    /** Remove a node from its current position in the list. */
    private detach(node: CacheNode<T>): void {
        if (node.prev) node.prev.next = node.next;
        if (node.next) node.next.prev = node.prev;
        node.prev = null;
        node.next = null;
    }

    /** Insert a node right after the head sentinel (MRU position). */
    private attachToHead(node: CacheNode<T>): void {
        node.next = this.head.next;
        node.prev = this.head;
        if (this.head.next) this.head.next.prev = node;
        this.head.next = node;
    }

    /** Remove a node from both the list and the map. */
    private removeNode(node: CacheNode<T>): void {
        this.detach(node);
        this.map.delete(node.key);
    }

    /** Evict the least-recently-used entry (just before the tail sentinel). */
    private evictLRU(): void {
        const lru = this.tail.prev;
        if (lru && lru !== this.head) {
            this.removeNode(lru);
        }
    }

    // ── TTL helpers (private) ────────────────────

    private isExpired(node: CacheNode<T>): boolean {
        return Date.now() - node.createdAt > this.ttlMs;
    }

    // ── Garbage Collection (private) ─────────────

    /**
     * Starts a periodic sweep that walks the entire list from tail → head
     * and removes expired entries. Walking from the tail is efficient
     * because older (more likely expired) entries cluster near the tail.
     */
    private startGarbageCollection(): void {
        this.gcTimer = setInterval(() => {
            let current = this.tail.prev;

            while (current && current !== this.head) {
                const prev = current.prev; // grab ref before potential detach
                if (this.isExpired(current)) {
                    this.removeNode(current);
                }
                current = prev;
            }
        }, this.gcIntervalMs);

        // Allow the Node.js process to exit even if the timer is still active.
        // This is critical for tests and graceful shutdown.
        if (this.gcTimer && typeof this.gcTimer === 'object' && 'unref' in this.gcTimer) {
            this.gcTimer.unref();
        }
    }
}
