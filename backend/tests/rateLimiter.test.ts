/**
 * Unit tests for the Token Bucket Rate Limiter.
 *
 * Covers: burst allowance, 429 after exhaustion, token refill over time,
 * Retry-After header, reset(), and per-IP isolation.
 */

import { TokenBucketRateLimiter } from '../src/middleware/rateLimiter';
import { Request, Response } from 'express';

// ── Helpers ──────────────────────────────────────

/** Create a minimal mock Express Request with a given IP. */
function mockRequest(ip = '127.0.0.1'): Partial<Request> {
    return {
        ip,
        headers: {},
        socket: { remoteAddress: ip } as any,
    };
}

/** Create a mock Express Response that captures status, headers, and JSON body. */
function mockResponse(): Partial<Response> & {
    _status: number;
    _json: any;
    _headers: Record<string, string | number>;
} {
    const res: any = {
        _status: 200,
        _json: null,
        _headers: {} as Record<string, string | number>,
        status(code: number) {
            res._status = code;
            return res;
        },
        json(body: any) {
            res._json = body;
            return res;
        },
        setHeader(name: string, value: string | number) {
            res._headers[name] = value;
            return res;
        },
    };
    return res;
}

// ── Tests ────────────────────────────────────────

describe('TokenBucketRateLimiter', () => {
    let limiter: TokenBucketRateLimiter;

    beforeEach(() => {
        limiter = new TokenBucketRateLimiter({
            maxTokens: 5,
            refillRate: 10 / 60,     // ~0.1667 tokens/sec
            cleanupIntervalMs: 300_000, // effectively disabled for tests
        });
    });

    afterEach(() => {
        limiter.destroy();
    });

    // ── Burst limit ─────────────────────────────

    describe('burst capacity', () => {
        it('should allow up to maxTokens requests in a burst', () => {
            const middleware = limiter.middleware();

            for (let i = 0; i < 5; i++) {
                const req = mockRequest();
                const res = mockResponse();
                let nextCalled = false;

                middleware(req as Request, res as any, () => { nextCalled = true; });

                expect(nextCalled).toBe(true);
                expect(res._status).toBe(200);
            }
        });

        it('should return 429 when tokens are exhausted', () => {
            const middleware = limiter.middleware();

            // Exhaust all 5 tokens
            for (let i = 0; i < 5; i++) {
                middleware(mockRequest() as Request, mockResponse() as any, () => { });
            }

            // 6th request should be rate-limited
            const req = mockRequest();
            const res = mockResponse();
            let nextCalled = false;

            middleware(req as Request, res as any, () => { nextCalled = true; });

            expect(nextCalled).toBe(false);
            expect(res._status).toBe(429);
            expect(res._json).toBeDefined();
            expect(res._json.error).toBe('Too Many Requests');
        });
    });

    // ── 429 response ────────────────────────────

    describe('429 response', () => {
        it('should include Retry-After header on 429', () => {
            const middleware = limiter.middleware();

            // Exhaust tokens
            for (let i = 0; i < 5; i++) {
                middleware(mockRequest() as Request, mockResponse() as any, () => { });
            }

            const res = mockResponse();
            middleware(mockRequest() as Request, res as any, () => { });

            expect(res._headers['Retry-After']).toBeDefined();
            expect(typeof res._headers['Retry-After']).toBe('number');
            expect(Number(res._headers['Retry-After'])).toBeGreaterThan(0);
        });

        it('should include X-RateLimit-Remaining as 0 on 429', () => {
            const middleware = limiter.middleware();

            for (let i = 0; i < 5; i++) {
                middleware(mockRequest() as Request, mockResponse() as any, () => { });
            }

            const res = mockResponse();
            middleware(mockRequest() as Request, res as any, () => { });

            expect(res._headers['X-RateLimit-Remaining']).toBe(0);
        });
    });

    // ── Token refill ────────────────────────────

    describe('token refill', () => {
        it('should refill tokens over time and allow new requests', async () => {
            const fastLimiter = new TokenBucketRateLimiter({
                maxTokens: 2,
                refillRate: 20,   // 20 tokens/sec → refills 1 token in 50 ms
                cleanupIntervalMs: 300_000,
            });

            const middleware = fastLimiter.middleware();

            // Exhaust 2 tokens
            middleware(mockRequest() as Request, mockResponse() as any, () => { });
            middleware(mockRequest() as Request, mockResponse() as any, () => { });

            // Should be blocked
            const resBlocked = mockResponse();
            middleware(mockRequest() as Request, resBlocked as any, () => { });
            expect(resBlocked._status).toBe(429);

            // Wait for refill (~100 ms should refill ~2 tokens at 20/sec)
            await new Promise((r) => setTimeout(r, 120));

            // Should be allowed again
            const resAllowed = mockResponse();
            let nextCalled = false;
            middleware(mockRequest() as Request, resAllowed as any, () => { nextCalled = true; });

            expect(nextCalled).toBe(true);
            expect(resAllowed._status).toBe(200);

            fastLimiter.destroy();
        });
    });

    // ── Per-IP isolation ────────────────────────

    describe('per-IP isolation', () => {
        it('should track tokens independently per IP', () => {
            const middleware = limiter.middleware();

            // Exhaust tokens for IP-A
            for (let i = 0; i < 5; i++) {
                middleware(mockRequest('1.1.1.1') as Request, mockResponse() as any, () => { });
            }

            // IP-A should be blocked
            const resA = mockResponse();
            middleware(mockRequest('1.1.1.1') as Request, resA as any, () => { });
            expect(resA._status).toBe(429);

            // IP-B should still be allowed
            const resB = mockResponse();
            let nextCalled = false;
            middleware(mockRequest('2.2.2.2') as Request, resB as any, () => { nextCalled = true; });
            expect(nextCalled).toBe(true);
        });
    });

    // ── reset() ─────────────────────────────────

    describe('reset', () => {
        it('should clear all buckets and allow new requests', () => {
            const middleware = limiter.middleware();

            // Exhaust tokens
            for (let i = 0; i < 5; i++) {
                middleware(mockRequest() as Request, mockResponse() as any, () => { });
            }

            const resBlocked = mockResponse();
            middleware(mockRequest() as Request, resBlocked as any, () => { });
            expect(resBlocked._status).toBe(429);

            // Reset
            limiter.reset();

            // Should be allowed again
            const resAllowed = mockResponse();
            let nextCalled = false;
            middleware(mockRequest() as Request, resAllowed as any, () => { nextCalled = true; });

            expect(nextCalled).toBe(true);
        });
    });

    // ── getInfo() ───────────────────────────────

    describe('getInfo', () => {
        it('should return limiter configuration and tracked IPs count', () => {
            const middleware = limiter.middleware();
            middleware(mockRequest('1.1.1.1') as Request, mockResponse() as any, () => { });
            middleware(mockRequest('2.2.2.2') as Request, mockResponse() as any, () => { });

            const info = limiter.getInfo();
            expect(info.totalTrackedIPs).toBe(2);
            expect(info.options.maxTokens).toBe(5);
            expect(info.options.refillRate).toBeCloseTo(10 / 60);
        });
    });

    // ── Rate limit headers on success ───────────

    describe('rate limit headers', () => {
        it('should include X-RateLimit-* headers on successful requests', () => {
            const middleware = limiter.middleware();
            const res = mockResponse();

            middleware(mockRequest() as Request, res as any, () => { });

            expect(res._headers['X-RateLimit-Limit']).toBe(5);
            expect(res._headers['X-RateLimit-Remaining']).toBeDefined();
            expect(res._headers['X-RateLimit-Reset']).toBeDefined();
        });
    });
});
