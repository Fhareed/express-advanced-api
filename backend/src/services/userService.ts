/**
 * UserService — Service layer managing the mock database, promise
 * coalescing, cache integration, and async queue dispatching.
 *
 * Promise Coalescing (deduplication):
 * When multiple concurrent requests ask for the same user ID, only the
 * first request triggers a DB fetch. Subsequent callers receive the same
 * Promise reference, avoiding duplicate work. The in-flight Promise is
 * removed from the map once it settles.
 *
 * Flow:  request → cache check → (miss) → coalesce check → queue → DB sim → cache set → respond
 */

import { v4 as uuidv4 } from 'uuid';
import { LRUCache } from '../cache/LRUCache';
import { AsyncQueue } from '../queue/asyncQueue';

// ──────────────────────────────────────────────
//  Types
// ──────────────────────────────────────────────

export interface User {
    id: string;
    name: string;
    email: string;
    role: string;
    createdAt: string;
}

export interface CreateUserDTO {
    name: string;
    email: string;
    role?: string;
}

export interface ServiceStats {
    totalRequests: number;
    avgResponseTimeMs: number;
    cacheStats: ReturnType<LRUCache['getStats']>;
    queueStats: ReturnType<AsyncQueue['getStats']>;
}

// ──────────────────────────────────────────────
//  Mock Database
// ──────────────────────────────────────────────

const mockDatabase: Map<string, User> = new Map([
    ['1', { id: '1', name: 'Alice Johnson', email: 'alice@example.com', role: 'admin', createdAt: '2024-01-15T10:00:00Z' }],
    ['2', { id: '2', name: 'Bob Smith', email: 'bob@example.com', role: 'user', createdAt: '2024-02-20T14:30:00Z' }],
    ['3', { id: '3', name: 'Charlie Brown', email: 'charlie@example.com', role: 'user', createdAt: '2024-03-10T09:15:00Z' }],
    ['4', { id: '4', name: 'Diana Prince', email: 'diana@example.com', role: 'moderator', createdAt: '2024-04-05T16:45:00Z' }],
    ['5', { id: '5', name: 'Eve Williams', email: 'eve@example.com', role: 'user', createdAt: '2024-05-01T11:20:00Z' }],
]);

// ──────────────────────────────────────────────
//  Service Class
// ──────────────────────────────────────────────

export class UserService {
    private readonly cache: LRUCache<User>;
    private readonly queue: AsyncQueue;

    /** In-flight promise map for coalescing duplicate DB fetches */
    private readonly inFlight: Map<string, Promise<User | null>> = new Map();

    /** Response-time tracking */
    private responseTimes: number[] = [];
    private totalRequests = 0;

    constructor(cache: LRUCache<User>, queue: AsyncQueue) {
        this.cache = cache;
        this.queue = queue;
    }

    // ── Public API ───────────────────────────────

    /**
     * Fetch a user by ID.
     *
     * 1. Check the cache — return immediately on hit.
     * 2. Check the in-flight map — if a fetch for this ID is already running,
     *    piggy-back on that Promise (coalescing).
     * 3. Otherwise, enqueue a new simulated DB fetch through the AsyncQueue.
     */
    async getUserById(id: string): Promise<User | null> {
        const start = Date.now();
        this.totalRequests++;

        // 1. Cache hit
        const cached = this.cache.get(id);
        if (cached) {
            this.recordResponseTime(start);
            return cached;
        }

        // 2. Promise coalescing — reuse in-flight fetch
        const existing = this.inFlight.get(id);
        if (existing) {
            const result = await existing;
            this.recordResponseTime(start);
            return result;
        }

        // 3. New fetch — enqueue through the async queue
        const fetchPromise = this.queue.enqueue<User | null>(() =>
            this.simulateDbFetch(id)
        );

        // Store the in-flight promise so concurrent requests can coalesce
        this.inFlight.set(id, fetchPromise);

        try {
            const user = await fetchPromise;

            // Cache the result if found
            if (user) {
                this.cache.set(id, user);
            }

            return user;
        } finally {
            // Always clean up the in-flight entry
            this.inFlight.delete(id);
            this.recordResponseTime(start);
        }
    }

    /**
     * Add a new user to the mock database and cache.
     */
    addUser(dto: CreateUserDTO): User {
        const id = uuidv4();
        const user: User = {
            id,
            name: dto.name,
            email: dto.email,
            role: dto.role ?? 'user',
            createdAt: new Date().toISOString(),
        };

        mockDatabase.set(id, user);
        this.cache.set(id, user);

        return user;
    }

    /**
     * Clear the entire cache and return confirmation.
     */
    clearCache(): { message: string; clearedAt: string } {
        this.cache.clear();
        return {
            message: 'Cache cleared successfully',
            clearedAt: new Date().toISOString(),
        };
    }

    /**
     * Return service-level statistics including cache stats,
     * queue stats, and average response time.
     */
    getServiceStats(): ServiceStats {
        return {
            totalRequests: this.totalRequests,
            avgResponseTimeMs: this.getAverageResponseTime(),
            cacheStats: this.cache.getStats(),
            queueStats: this.queue.getStats(),
        };
    }

    // ── Private helpers ──────────────────────────

    /**
     * Simulate a database fetch with a 200 ms delay.
     * Returns `null` if the ID doesn't exist in the mock DB.
     */
    private simulateDbFetch(id: string): Promise<User | null> {
        return new Promise((resolve) => {
            setTimeout(() => {
                const user = mockDatabase.get(id) ?? null;
                resolve(user);
            }, 200);
        });
    }

    /**
     * Record a response time sample and keep the array bounded
     * (last 1 000 samples) to avoid unbounded memory growth.
     */
    private recordResponseTime(startMs: number): void {
        const elapsed = Date.now() - startMs;
        this.responseTimes.push(elapsed);

        // Sliding window — keep only the most recent 1 000 samples
        if (this.responseTimes.length > 1000) {
            this.responseTimes = this.responseTimes.slice(-1000);
        }
    }

    /**
     * Compute the average response time from recorded samples.
     */
    private getAverageResponseTime(): number {
        if (this.responseTimes.length === 0) return 0;
        const sum = this.responseTimes.reduce((a, b) => a + b, 0);
        return Math.round((sum / this.responseTimes.length) * 100) / 100;
    }
}
