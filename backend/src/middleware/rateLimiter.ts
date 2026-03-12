/**
 * Token Bucket Rate Limiter — Express middleware
 *
 * Algorithm: Each client (identified by IP) gets a "bucket" of tokens.
 * Every request consumes one token. Tokens are refilled at a steady rate,
 * but the bucket has a maximum capacity (burst limit), so clients can
 * send short bursts without being throttled.
 *
 * Configuration (per requirements):
 *   • Overall rate:   10 requests / minute  → ~1 token every 6 000 ms
 *   • Burst capacity: 5 requests  per 10-second window
 *
 * When the bucket is empty the middleware responds with 429 Too Many
 * Requests and a `Retry-After` header indicating how many seconds the
 * client should wait before retrying.
 *
 * Architectural notes:
 * - Per-IP tracking uses an in-memory Map. In a multi-instance deployment
 *   this would need to be replaced with a shared store (e.g. Redis).
 * - A periodic cleanup sweeps stale buckets (clients that haven't sent
 *   requests for a while) to bound memory usage.
 */

import { Request, Response, NextFunction } from 'express';

// ──────────────────────────────────────────────
//  Types
// ──────────────────────────────────────────────

interface BucketState {
    /** Current number of tokens available */
    tokens: number;
    /** Timestamp (epoch ms) of the last refill calculation */
    lastRefill: number;
    /** Timestamp (epoch ms) of the last request (for stale-bucket cleanup) */
    lastRequest: number;
}

export interface RateLimiterOptions {
    /** Max tokens the bucket can hold (burst capacity). Default: 5 */
    maxTokens?: number;
    /** Rate at which tokens are added, in tokens per second. Default: 10/60 ≈ 0.1667 */
    refillRate?: number;
    /** Interval in ms to sweep stale buckets. Default: 60 000 (1 min) */
    cleanupIntervalMs?: number;
    /** A bucket is considered stale if no request has been made for this long (ms). Default: 300 000 (5 min) */
    staleBucketThresholdMs?: number;
}

export interface RateLimiterInfo {
    totalTrackedIPs: number;
    options: {
        maxTokens: number;
        refillRate: number;
    };
}

// ──────────────────────────────────────────────
//  Implementation
// ──────────────────────────────────────────────

export class TokenBucketRateLimiter {
    private readonly maxTokens: number;
    private readonly refillRate: number;             // tokens per second
    private readonly cleanupIntervalMs: number;
    private readonly staleBucketThresholdMs: number;

    private readonly buckets: Map<string, BucketState> = new Map();
    private cleanupTimer: ReturnType<typeof setInterval> | null = null;

    constructor(options: RateLimiterOptions = {}) {
        this.maxTokens = options.maxTokens ?? 5;
        // 10 requests per 60 seconds = 1/6 tokens per second
        this.refillRate = options.refillRate ?? 10 / 60;
        this.cleanupIntervalMs = options.cleanupIntervalMs ?? 60_000;
        this.staleBucketThresholdMs = options.staleBucketThresholdMs ?? 300_000;

        this.startCleanup();
    }

    // ── Express middleware factory ───────────────

    /**
     * Returns an Express middleware function that enforces rate limits.
     */
    middleware(): (req: Request, res: Response, next: NextFunction) => void {
        return (req: Request, res: Response, next: NextFunction): void => {
            const clientIP = this.getClientIP(req);
            const now = Date.now();

            // Get or create bucket for this client
            let bucket = this.buckets.get(clientIP);
            if (!bucket) {
                bucket = {
                    tokens: this.maxTokens,
                    lastRefill: now,
                    lastRequest: now,
                };
                this.buckets.set(clientIP, bucket);
            }

            // Refill tokens based on elapsed time (lazy refill)
            this.refillBucket(bucket, now);
            bucket.lastRequest = now;

            if (bucket.tokens >= 1) {
                // Consume one token and allow request
                bucket.tokens -= 1;

                // Set informational headers
                res.setHeader('X-RateLimit-Limit', this.maxTokens);
                res.setHeader('X-RateLimit-Remaining', Math.floor(bucket.tokens));
                res.setHeader('X-RateLimit-Reset', Math.ceil(now / 1000 + (this.maxTokens - bucket.tokens) / this.refillRate));

                next();
            } else {
                // No tokens left — calculate wait time
                const retryAfterSeconds = Math.ceil(1 / this.refillRate);

                res.setHeader('Retry-After', retryAfterSeconds);
                res.setHeader('X-RateLimit-Limit', this.maxTokens);
                res.setHeader('X-RateLimit-Remaining', 0);
                res.setHeader('X-RateLimit-Reset', Math.ceil(now / 1000 + retryAfterSeconds));

                res.status(429).json({
                    error: 'Too Many Requests',
                    message: `Rate limit exceeded. Please retry after ${retryAfterSeconds} second(s).`,
                    retryAfter: retryAfterSeconds,
                });
            }
        };
    }

    // ── Public helpers ───────────────────────────

    /**
     * Return diagnostic info about the rate limiter state.
     */
    getInfo(): RateLimiterInfo {
        return {
            totalTrackedIPs: this.buckets.size,
            options: {
                maxTokens: this.maxTokens,
                refillRate: this.refillRate,
            },
        };
    }

    /**
     * Reset all buckets (useful for testing).
     */
    reset(): void {
        this.buckets.clear();
    }

    /**
     * Stop the cleanup timer (for graceful shutdown / testing).
     */
    destroy(): void {
        if (this.cleanupTimer) {
            clearInterval(this.cleanupTimer);
            this.cleanupTimer = null;
        }
        this.buckets.clear();
    }

    // ── Private helpers ──────────────────────────

    /**
     * Lazily refill tokens based on time elapsed since the last refill.
     * Tokens accumulate continuously but are capped at `maxTokens`.
     */
    private refillBucket(bucket: BucketState, now: number): void {
        const elapsedMs = now - bucket.lastRefill;
        const elapsedSeconds = elapsedMs / 1000;
        const tokensToAdd = elapsedSeconds * this.refillRate;

        if (tokensToAdd > 0) {
            bucket.tokens = Math.min(this.maxTokens, bucket.tokens + tokensToAdd);
            bucket.lastRefill = now;
        }
    }

    /**
     * Extract the client IP from the request, respecting common proxy
     * headers. Falls back to the socket remote address.
     */
    private getClientIP(req: Request): string {
        const forwarded = req.headers['x-forwarded-for'];
        if (typeof forwarded === 'string') {
            return forwarded.split(',')[0].trim();
        }
        return req.ip || req.socket.remoteAddress || 'unknown';
    }

    /**
     * Periodically purge buckets for IPs that haven't made a request
     * in a while, so the Map doesn't grow unbounded.
     */
    private startCleanup(): void {
        this.cleanupTimer = setInterval(() => {
            const now = Date.now();
            for (const [ip, bucket] of this.buckets) {
                if (now - bucket.lastRequest > this.staleBucketThresholdMs) {
                    this.buckets.delete(ip);
                }
            }
        }, this.cleanupIntervalMs);

        if (this.cleanupTimer && typeof this.cleanupTimer === 'object' && 'unref' in this.cleanupTimer) {
            this.cleanupTimer.unref();
        }
    }
}

// ──────────────────────────────────────────────
//  Default export — ready-to-use middleware
// ──────────────────────────────────────────────

/**
 * Pre-configured rate limiter instance with the specified requirements:
 *   • 10 requests / minute overall
 *   • burst capacity of 5 requests per 10-second window
 */
export const defaultRateLimiter = new TokenBucketRateLimiter({
    maxTokens: 5,
    refillRate: 10 / 60,   // ≈ 0.1667 tokens/sec
});

export const rateLimiterMiddleware = defaultRateLimiter.middleware();
