/**
 * User Routes — Express router for all user-related endpoints.
 *
 * GET    /users/:id     → Fetch user (cache → coalesce → DB) or 404
 * POST   /users         → Create user in mock DB + cache
 * DELETE /cache         → Clear the LRU cache
 * GET    /cache-status  → Return cache stats + avg response time
 */

import { Router, Request, Response } from 'express';
import { UserService, CreateUserDTO } from '../services/userService';

export function createUserRouter(userService: UserService): Router {
    const router = Router();

    // ── GET /users/:id ──────────────────────────

    router.get('/users/:id', async (req: Request, res: Response) => {
        try {
            const { id } = req.params;

            if (!id || id.trim().length === 0) {
                res.status(400).json({
                    error: 'Bad Request',
                    message: 'User ID parameter is required',
                });
                return;
            }

            const user = await userService.getUserById(id);

            if (!user) {
                res.status(404).json({
                    error: 'Not Found',
                    message: `User with ID "${id}" was not found`,
                });
                return;
            }

            res.json({ data: user });
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            res.status(500).json({
                error: 'Internal Server Error',
                message,
            });
        }
    });

    // ── POST /users ─────────────────────────────

    router.post('/users', (req: Request, res: Response) => {
        try {
            const { name, email, role } = req.body as CreateUserDTO;

            // Validation
            if (!name || typeof name !== 'string' || name.trim().length === 0) {
                res.status(400).json({
                    error: 'Bad Request',
                    message: '"name" is required and must be a non-empty string',
                });
                return;
            }

            if (!email || typeof email !== 'string' || !email.includes('@')) {
                res.status(400).json({
                    error: 'Bad Request',
                    message: '"email" is required and must be a valid email address',
                });
                return;
            }

            const user = userService.addUser({ name: name.trim(), email: email.trim(), role });

            res.status(201).json({
                message: 'User created successfully',
                data: user,
            });
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            res.status(500).json({
                error: 'Internal Server Error',
                message,
            });
        }
    });

    // ── DELETE /cache ───────────────────────────

    router.delete('/cache', (_req: Request, res: Response) => {
        try {
            const result = userService.clearCache();
            res.json(result);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            res.status(500).json({
                error: 'Internal Server Error',
                message,
            });
        }
    });

    // ── GET /cache-status ──────────────────────

    router.get('/cache-status', (_req: Request, res: Response) => {
        try {
            const stats = userService.getServiceStats();
            res.json({
                cache: {
                    size: stats.cacheStats.size,
                    maxSize: stats.cacheStats.maxSize,
                    hits: stats.cacheStats.hits,
                    misses: stats.cacheStats.misses,
                    ttlMs: stats.cacheStats.ttlMs,
                },
                queue: stats.queueStats,
                performance: {
                    totalRequests: stats.totalRequests,
                    avgResponseTimeMs: stats.avgResponseTimeMs,
                },
            });
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            res.status(500).json({
                error: 'Internal Server Error',
                message,
            });
        }
    });

    return router;
}
