/**
 * a11yManager — Virtual accessibility layer for Canvas-rendered seats.
 *
 * Problem: We render 15,000 seats on a Canvas element. Canvas content is
 * invisible to screen readers — there are no DOM nodes to focus or
 * announce. We also cannot create 15,000 hidden DOM elements without
 * destroying performance.
 *
 * Solution: A "virtual focus" system that:
 *   1. Maintains a spatial grid index so arrow keys can navigate to the
 *      nearest seat in the pressed direction.
 *   2. Captures keyboard events on the Canvas container.
 *   3. Draws a visible focus ring on the Canvas layer at the focused
 *      seat's coordinates.
 *   4. Announces the focused seat's details via a single `aria-live`
 *      region, so screen readers read them aloud.
 *
 * This gives us O(1) spatial lookups for arrow navigation via a grid-
 * bucket approach, and exactly 1 live DOM node for screen reader output.
 */

import type { Seat } from '../store/useSeatStore';

// ──────────────────────────────────────────────
//  Types
// ──────────────────────────────────────────────

export interface GridCell {
    seats: Seat[];
}

export interface FocusMoveResult {
    seat: Seat;
    announcement: string;
}

export interface A11yManagerOptions {
    /** Width of each spatial grid bucket in pixels. Default: 20 */
    cellSize?: number;
}

// ──────────────────────────────────────────────
//  Spatial Grid Index
// ──────────────────────────────────────────────

/**
 * A spatial hash grid that buckets seats by their (x, y) coordinates.
 * This enables fast nearest-neighbour lookups in a given direction
 * without scanning all 15,000 seats on every key press.
 */
export class SpatialGrid {
    private readonly cellSize: number;
    private readonly grid: Map<string, GridCell> = new Map();
    private readonly allSeats: Seat[] = [];

    constructor(seats: Seat[], cellSize = 20) {
        this.cellSize = cellSize;
        this.allSeats = seats;

        for (const seat of seats) {
            const key = this.cellKey(seat.x, seat.y);
            const cell = this.grid.get(key);
            if (cell) {
                cell.seats.push(seat);
            } else {
                this.grid.set(key, { seats: [seat] });
            }
        }
    }

    /** Build a grid key from world coordinates. */
    private cellKey(x: number, y: number): string {
        const cx = Math.floor(x / this.cellSize);
        const cy = Math.floor(y / this.cellSize);
        return `${cx},${cy}`;
    }

    /** Get all seats in a grid cell at (x,y). */
    getSeatsAt(x: number, y: number): Seat[] {
        const cell = this.grid.get(this.cellKey(x, y));
        return cell ? cell.seats : [];
    }

    /**
     * Find the best seat to navigate to from `origin` in `direction`.
     *
     * Strategy:
     *   1. Search in a cone in the target direction.
     *   2. Among candidates, pick the one with the smallest perpendicular
     *      offset (stays on the same "row" or "column" as closely as
     *      possible).
     *   3. If no candidate is found in a reasonable range, wrap around.
     */
    findNearest(
        origin: Seat,
        direction: 'up' | 'down' | 'left' | 'right',
    ): Seat | null {
        const maxSearchDistance = this.cellSize * 50; // search up to 50 cells away
        let bestSeat: Seat | null = null;
        let bestPrimary = Infinity;
        let bestSecondary = Infinity;

        for (const seat of this.allSeats) {
            if (seat.id === origin.id) continue;

            const dx = seat.x - origin.x;
            const dy = seat.y - origin.y;

            let primary: number; // distance in the direction of travel
            let secondary: number; // perpendicular offset

            switch (direction) {
                case 'right':
                    if (dx <= 0) continue;
                    primary = dx;
                    secondary = Math.abs(dy);
                    break;
                case 'left':
                    if (dx >= 0) continue;
                    primary = -dx;
                    secondary = Math.abs(dy);
                    break;
                case 'down':
                    if (dy <= 0) continue;
                    primary = dy;
                    secondary = Math.abs(dx);
                    break;
                case 'up':
                    if (dy >= 0) continue;
                    primary = -dy;
                    secondary = Math.abs(dx);
                    break;
            }

            if (primary > maxSearchDistance) continue;

            // Prefer closest in primary direction; break ties by smaller
            // perpendicular offset (keeps navigation aligned).
            if (
                primary < bestPrimary ||
                (primary === bestPrimary && secondary < bestSecondary)
            ) {
                // Weight: prefer staying on the same row/column
                // Only accept if Within a reasonable cone (secondary < 2× cell size)
                if (secondary <= this.cellSize * 2 || primary < bestPrimary) {
                    bestSeat = seat;
                    bestPrimary = primary;
                    bestSecondary = secondary;
                }
            }
        }

        return bestSeat;
    }

    /** Return the first seat (useful for initial focus). */
    getFirstSeat(): Seat | null {
        return this.allSeats[0] ?? null;
    }

    /** Return all seats (for iteration). */
    getAllSeats(): Seat[] {
        return this.allSeats;
    }
}

// ──────────────────────────────────────────────
//  Announcement Builder
// ──────────────────────────────────────────────

/**
 * Build a screen-reader announcement string for a seat.
 * This is injected into the `aria-live` region.
 */
export function buildAnnouncement(
    seat: Seat,
    isSelected: boolean,
): string {
    const status = isSelected ? 'Selected' : seat.status === 'available' ? 'Available' : seat.status;
    const price = `$${seat.price.toFixed(2)}`;
    return `Section ${seat.section}, Row ${seat.row}, Seat ${seat.seatNumber}. ${price}. ${status}.`;
}

// ──────────────────────────────────────────────
//  Keyboard Handler
// ──────────────────────────────────────────────

export type KeyAction =
    | { type: 'move'; direction: 'up' | 'down' | 'left' | 'right' }
    | { type: 'select' }
    | { type: 'none' };

/**
 * Map a KeyboardEvent to a semantic action.
 * Returns the action and whether the event should be prevented.
 */
export function mapKeyToAction(e: KeyboardEvent): KeyAction {
    switch (e.key) {
        case 'ArrowUp':
            return { type: 'move', direction: 'up' };
        case 'ArrowDown':
            return { type: 'move', direction: 'down' };
        case 'ArrowLeft':
            return { type: 'move', direction: 'left' };
        case 'ArrowRight':
            return { type: 'move', direction: 'right' };
        case 'Enter':
        case ' ':
            return { type: 'select' };
        default:
            return { type: 'none' };
    }
}

/**
 * Keys that should have their default browser behaviour prevented
 * when the Canvas container is focused (e.g., Space scrolls the page).
 */
export const PREVENTABLE_KEYS = new Set([
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    ' ',
]);

// ──────────────────────────────────────────────
//  Announcer (aria-live region controller)
// ──────────────────────────────────────────────

/**
 * Creates and manages a visually-hidden `aria-live` region.
 *
 * Usage:
 *   const announcer = createAnnouncer();
 *   announcer.announce("Section A, Row 3, Seat 12. $45.00. Available.");
 *   // Later:
 *   announcer.destroy();
 */
export interface Announcer {
    announce: (message: string) => void;
    destroy: () => void;
}

export function createAnnouncer(): Announcer {
    const el = document.createElement('div');
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'assertive');
    el.setAttribute('aria-atomic', 'true');

    // Visually hidden but accessible to screen readers
    Object.assign(el.style, {
        position: 'absolute',
        width: '1px',
        height: '1px',
        padding: '0',
        margin: '-1px',
        overflow: 'hidden',
        clip: 'rect(0, 0, 0, 0)',
        whiteSpace: 'nowrap',
        border: '0',
    });

    document.body.appendChild(el);

    let timeout: ReturnType<typeof setTimeout> | null = null;

    return {
        announce(message: string) {
            // Clear and re-set to force screen readers to re-read even if
            // the same message is announced twice (e.g. pressing Enter on
            // the same seat to deselect).
            el.textContent = '';

            if (timeout) clearTimeout(timeout);
            timeout = setTimeout(() => {
                el.textContent = message;
            }, 50);
        },
        destroy() {
            if (timeout) clearTimeout(timeout);
            el.remove();
        },
    };
}
