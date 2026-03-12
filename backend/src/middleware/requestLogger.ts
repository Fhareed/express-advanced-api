/**
 * Request Logger Middleware — Logs incoming requests and their responses
 * with method, path, status code, and duration.
 */

import { Request, Response, NextFunction } from 'express';

// ── ANSI color codes for terminal output ─────

const colors = {
    reset: '\x1b[0m',
    dim: '\x1b[2m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    red: '\x1b[31m',
    cyan: '\x1b[36m',
    magenta: '\x1b[35m',
    white: '\x1b[37m',
} as const;

function statusColor(code: number): string {
    if (code >= 500) return colors.red;
    if (code >= 400) return colors.yellow;
    if (code >= 300) return colors.cyan;
    if (code >= 200) return colors.green;
    return colors.white;
}

function methodColor(method: string): string {
    switch (method) {
        case 'GET': return colors.green;
        case 'POST': return colors.cyan;
        case 'PUT': return colors.yellow;
        case 'PATCH': return colors.yellow;
        case 'DELETE': return colors.red;
        default: return colors.white;
    }
}

// ── Middleware ────────────────────────────────

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
    const start = Date.now();
    const timestamp = new Date().toISOString();

    // Log incoming request
    console.log(
        `${colors.dim}[${timestamp}]${colors.reset} ` +
        `${methodColor(req.method)}${req.method.padEnd(7)}${colors.reset} ` +
        `${req.originalUrl} ` +
        `${colors.dim}← incoming${colors.reset}`
    );

    // Capture the response finish event
    res.on('finish', () => {
        const duration = Date.now() - start;
        const status = res.statusCode;

        console.log(
            `${colors.dim}[${new Date().toISOString()}]${colors.reset} ` +
            `${methodColor(req.method)}${req.method.padEnd(7)}${colors.reset} ` +
            `${req.originalUrl} ` +
            `${statusColor(status)}${status}${colors.reset} ` +
            `${colors.dim}${duration}ms${colors.reset}`
        );
    });

    next();
}
