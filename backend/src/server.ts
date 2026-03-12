/**
 * Server Entry Point — Wires together all components and starts Express.
 *
 * Component graph:
 *   LRUCache ──┐
 *              ├──▶ UserService ──▶ UserRoutes ──▶ Express App
 *   AsyncQueue─┘
 *   TokenBucketRateLimiter ──▶ middleware ──▶ Express App
 */

import express from 'express';
import { LRUCache } from './cache/LRUCache';
import { AsyncQueue } from './queue/asyncQueue';
import { TokenBucketRateLimiter } from './middleware/rateLimiter';
import { requestLogger } from './middleware/requestLogger';
import { UserService, User } from './services/userService';
import { createUserRouter } from './routes/userRoutes';

// ──────────────────────────────────────────────
//  Instantiate components
// ──────────────────────────────────────────────

const cache = new LRUCache<User>({
    maxSize: 100,
    ttlMs: 60_000,         // 60 seconds
    gcIntervalMs: 10_000,  // 10 seconds
});

const queue = new AsyncQueue({
    concurrency: 3,
});

const rateLimiter = new TokenBucketRateLimiter({
    maxTokens: 5,
    refillRate: 10 / 60,   // 10 requests per minute
});

const userService = new UserService(cache, queue);

// ──────────────────────────────────────────────
//  Express App
// ──────────────────────────────────────────────

const app = express();
const PORT = parseInt(process.env.PORT ?? '3000', 10);

// Global middleware
app.use(requestLogger);
app.use(express.json());
app.use(rateLimiter.middleware());

// Health check (not rate-limited — useful for load balancers)
app.get('/health', (_req, res) => {
    res.json({ status: 'ok', uptime: process.uptime() });
});

// API routes
app.use('/api', createUserRouter(userService));

// ──────────────────────────────────────────────
//  Start Server
// ──────────────────────────────────────────────

const server = app.listen(PORT, () => {
    console.log(`
╔════════════════════════════════════════════════════════╗
║  Express Advanced API                                  ║
║  Running on http://localhost:${PORT}                      ║
║                                                        ║
║  Endpoints:                                            ║
║    GET    /api/users/:id   — Fetch user                ║
║    POST   /api/users       — Create user               ║
║    DELETE /api/cache       — Clear cache               ║
║    GET    /api/cache-status — Cache statistics          ║
║    GET    /health          — Health check               ║
╚════════════════════════════════════════════════════════╝
    `);
});

// ──────────────────────────────────────────────
//  Graceful Shutdown
// ──────────────────────────────────────────────

function gracefulShutdown(signal: string): void {
    console.log(`\n[${signal}] Shutting down gracefully…`);

    cache.destroy();
    rateLimiter.destroy();

    server.close(() => {
        console.log('HTTP server closed.');
        process.exit(0);
    });

    // Force exit after 5 seconds if connections hang
    setTimeout(() => {
        console.error('Forced shutdown — timeout exceeded.');
        process.exit(1);
    }, 5_000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

export default app;
