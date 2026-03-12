/**
 * AsyncQueue — An array-based in-memory task queue with configurable
 * concurrency that processes work without blocking the main event loop.
 *
 * Design decisions:
 * - Uses `setImmediate` (or `setTimeout(0)` as fallback) between task
 *   executions to yield control back to the event loop, preventing
 *   long chains of async work from starving I/O.
 * - Each `enqueue` call returns a Promise that resolves (or rejects)
 *   when the task has been processed, giving callers a natural async
 *   interface to wait for results.
 * - The queue drains automatically — as active slots free up, pending
 *   tasks are pulled in FIFO order.
 *
 * This is intentionally simple (no persistence, no retry logic). For
 * production use you would add dead-letter semantics, back-pressure,
 * and an external backing store.
 */

// ──────────────────────────────────────────────
//  Types
// ──────────────────────────────────────────────

/** A task is any async function that produces a result of type T. */
export type Task<T> = () => Promise<T>;

interface QueueItem<T> {
    task: Task<T>;
    resolve: (value: T) => void;
    reject: (reason: unknown) => void;
    enqueuedAt: number;
}

export interface QueueStats {
    /** Number of tasks waiting to be processed */
    pending: number;
    /** Number of tasks currently being processed */
    active: number;
    /** Total number of tasks that have completed successfully */
    completed: number;
    /** Total number of tasks that have failed */
    failed: number;
    /** Maximum concurrent tasks allowed */
    concurrency: number;
}

export interface AsyncQueueOptions {
    /** Maximum number of tasks processed concurrently. Default: 3 */
    concurrency?: number;
}

// ──────────────────────────────────────────────
//  Implementation
// ──────────────────────────────────────────────

export class AsyncQueue {
    private readonly concurrency: number;

    /** FIFO queue of pending tasks */
    private readonly queue: Array<QueueItem<unknown>> = [];

    /** Number of currently executing tasks */
    private activeCount = 0;

    /** Counters */
    private completedCount = 0;
    private failedCount = 0;

    constructor(options: AsyncQueueOptions = {}) {
        this.concurrency = options.concurrency ?? 3;
    }

    // ── Public API ───────────────────────────────

    /**
     * Add a task to the queue.
     * Returns a Promise that settles when the task is eventually executed.
     */
    enqueue<T>(task: Task<T>): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            this.queue.push({
                task: task as Task<unknown>,
                resolve: resolve as (value: unknown) => void,
                reject,
                enqueuedAt: Date.now(),
            });

            // Kick off processing (no-op if already at max concurrency)
            this.processNext();
        });
    }

    /**
     * Return a snapshot of the queue's state.
     */
    getStats(): QueueStats {
        return {
            pending: this.queue.length,
            active: this.activeCount,
            completed: this.completedCount,
            failed: this.failedCount,
            concurrency: this.concurrency,
        };
    }

    /**
     * Returns the number of pending items.
     */
    get size(): number {
        return this.queue.length;
    }

    /**
     * Returns true if there are no pending or active tasks.
     */
    get isEmpty(): boolean {
        return this.queue.length === 0 && this.activeCount === 0;
    }

    /**
     * Drain the pending queue (reject all pending items) but let active
     * tasks finish. Useful for graceful shutdown.
     */
    clear(): void {
        while (this.queue.length > 0) {
            const item = this.queue.shift();
            if (item) {
                item.reject(new Error('Queue cleared — task was cancelled'));
            }
        }
    }

    // ── Private helpers ──────────────────────────

    /**
     * Attempt to run the next pending task if a concurrency slot is open.
     * Uses `setImmediate` (or `setTimeout(0)`) to yield to the event loop
     * before processing, preventing long synchronous chains.
     */
    private processNext(): void {
        if (this.activeCount >= this.concurrency || this.queue.length === 0) {
            return;
        }

        const item = this.queue.shift();
        if (!item) return;

        this.activeCount++;

        // Yield to the event loop before executing the task
        const scheduleExecution = typeof setImmediate === 'function'
            ? setImmediate
            : (fn: () => void) => setTimeout(fn, 0);

        scheduleExecution(() => {
            item
                .task()
                .then((result) => {
                    this.completedCount++;
                    item.resolve(result);
                })
                .catch((error: unknown) => {
                    this.failedCount++;
                    item.reject(error);
                })
                .finally(() => {
                    this.activeCount--;
                    // After finishing, try to process next pending task
                    this.processNext();
                });
        });
    }
}
