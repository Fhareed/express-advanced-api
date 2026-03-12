# Express Advanced API

A high-performance Express.js API demonstrating custom in-memory data structures, rate limiting, promise coalescing, and async task queuing — built entirely without external cache/queue libraries.

## Quick Start

```bash
# Install dependencies
npm install

# Development (with ts-node)
npm run dev

# Build & run production
npm run build
npm start

# Run tests
npm test

# Tests with coverage
npm run test:coverage
```

The server starts on `http://localhost:3000` (override with `PORT` env variable).

---

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/users/:id` | Fetch a user by ID (cache → coalesce → DB sim) |
| `POST` | `/api/users` | Create a new user (`{ name, email, role? }`) |
| `DELETE` | `/api/cache` | Clear the entire LRU cache |
| `GET` | `/api/cache-status` | Cache size, hits, misses, avg response time |
| `GET` | `/health` | Health check (not rate-limited) |

### Example Requests

```bash
# Fetch user
curl http://localhost:3000/api/users/1

# Create user
curl -X POST http://localhost:3000/api/users \
  -H "Content-Type: application/json" \
  -d '{"name":"Frank","email":"frank@example.com","role":"user"}'

# Cache status
curl http://localhost:3000/api/cache-status

# Clear cache
curl -X DELETE http://localhost:3000/api/cache
```

---

## Architecture & Trade-offs

### 1. Custom LRU Cache (`src/cache/LRUCache.ts`)

**Structure:** Doubly-linked list + `Map<string, Node>`.

| Operation | Complexity |
|-----------|-----------|
| `get(key)` | O(1) |
| `set(key, value)` | O(1) |
| `delete(key)` | O(1) |
| Eviction | O(1) |

**Why not a plain Map?** A `Map` preserves insertion order, but promoting an entry on access requires deleting and re-inserting — which is O(1) amortised but involves hash recalculation. The linked-list approach gives deterministic O(1) promotion with a simple pointer swap.

**TTL:** Each node stores a `createdAt` timestamp. Expiration is checked lazily on access **and** eagerly via a background `setInterval` sweep (GC). The GC walks tail → head because the oldest (most likely expired) entries cluster near the tail, making early termination possible in the common case.

**Trade-off — GC interval:** The default 10-second sweep balances memory reclamation speed vs. CPU overhead. In a high-write scenario, a shorter interval reclaims memory faster; in a read-heavy scenario, lazy TTL checks handle most expiration and the GC does very little work.

### 2. Promise Coalescing (`src/services/userService.ts`)

**Problem:** When 100 concurrent requests hit `GET /users/1`, without coalescing each triggers an independent 200 ms simulated DB call — 100 duplicate queries doing identical work.

**Solution:** An `inFlight` map stores the Promise for each in-progress fetch, keyed by user ID. The flow:

```
Request A (id=1) → cache miss → creates Promise P → stores inFlight["1"] = P → awaits P
Request B (id=1) → cache miss → finds inFlight["1"] = P → awaits P (coalesced!)
Request C (id=1) → cache miss → finds inFlight["1"] = P → awaits P (coalesced!)
P resolves → cache.set("1", user) → inFlight["1"] deleted → A, B, C all respond
```

**Trade-off:** The first request pays the full latency; coalesced requests get the same latency minus any queue wait. If the first request fails, all coalesced callers receive the same error. In production, you might want per-caller retry policies or a circuit breaker.

### 3. Token Bucket Rate Limiter (`src/middleware/rateLimiter.ts`)

**Algorithm:** Each client IP gets a bucket with `maxTokens = 5` (burst capacity). Tokens refill at `10/60 ≈ 0.167 tokens/sec` (10 requests per minute sustained). Refill is **lazy** — computed on each request based on elapsed time since last refill — avoiding timers per client.

**Why Token Bucket over Fixed Window?** A fixed window (e.g., 10 req/min) allows a burst of 10 at 0:59 and another 10 at 1:01 — effectively 20 in 2 seconds. Token Bucket smooths this: the burst is capped at `maxTokens`, and the refill rate enforces the sustained limit.

**Trade-off — In-memory per-IP Map:** Simple and fast, but not shared across multiple server instances. A Redis-backed store would be needed for horizontal scaling. A periodic cleanup sweep purges stale buckets (IPs that haven't made requests in 5 minutes) to prevent unbounded memory growth.

### 4. Async Processing Queue (`src/queue/asyncQueue.ts`)

**Structure:** A simple array-based FIFO queue with configurable concurrency (default: 3). Tasks are executed via `setImmediate` / `setTimeout(0)` to yield to the event loop between executions, preventing I/O starvation.

**Trade-off:** No persistence, no retry logic, no dead-letter queue. If the process crashes, queued tasks are lost. This is acceptable for a cache-warming use case where the data can be re-fetched, but production systems would need durable queues (e.g., BullMQ, SQS).

---

## Project Structure

```
backend/
├── src/
│   ├── cache/
│   │   └── LRUCache.ts          # Custom LRU cache with TTL & GC
│   ├── middleware/
│   │   └── rateLimiter.ts       # Token Bucket rate limiter
│   ├── queue/
│   │   └── asyncQueue.ts        # Array-based async task queue
│   ├── routes/
│   │   └── userRoutes.ts        # Express route handlers
│   ├── services/
│   │   └── userService.ts       # Business logic + promise coalescing
│   └── server.ts                # Express app entry point
├── tests/
│   ├── lruCache.test.ts         # Cache unit tests
│   └── rateLimiter.test.ts      # Rate limiter unit tests
├── jest.config.ts
├── tsconfig.json
└── package.json
```

---

## Testing

Tests use Jest with `ts-jest`. Run with:

```bash
npm test                 # standard run
npm run test:watch       # watch mode
npm run test:coverage    # with coverage report
```

**LRU Cache tests** cover: get/set, LRU eviction, TTL expiration, `has()`, `clear()`, `delete()`, and stats accuracy.

**Rate Limiter tests** cover: burst capacity, 429 response, `Retry-After` header, token refill over time, per-IP isolation, `reset()`, and `getInfo()`.

---

## License

MIT
