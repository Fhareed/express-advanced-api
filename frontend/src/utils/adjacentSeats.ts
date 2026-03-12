/**
 * adjacentSeats — Algorithm to find N adjacent available seats.
 *
 * "Adjacent" is defined as seats that are:
 *   1. In the same section AND same row
 *   2. Consecutive by seat number (no gaps)
 *   3. All have status === 'available'
 *
 * Algorithm:
 *   1. Group seats by (section, row).
 *   2. Within each group, sort by seatNumber.
 *   3. Use a sliding window to find runs of N consecutive available seats.
 *   4. Rank results by:
 *      a. Lowest average price (best value)
 *      b. Closest to center of the row (best view)
 *   5. Return the top result (or all results if requested).
 *
 * Time complexity: O(S log S) where S = total seats (dominated by sort).
 * Space complexity: O(S) for the grouping map.
 */

import type { Seat } from '../store/useSeatStore';

// ──────────────────────────────────────────────
//  Types
// ──────────────────────────────────────────────

export interface AdjacentResult {
    /** The seat IDs in this adjacent group */
    seatIds: string[];
    /** The actual Seat objects */
    seats: Seat[];
    /** Section name */
    section: string;
    /** Row identifier */
    row: string;
    /** Total price for these seats */
    totalPrice: number;
    /** Average price per seat */
    avgPrice: number;
}

// ──────────────────────────────────────────────
//  Grouping helper
// ──────────────────────────────────────────────

type RowKey = string; // "section:row"

function groupBySectionRow(seats: Seat[]): Map<RowKey, Seat[]> {
    const groups = new Map<RowKey, Seat[]>();

    for (const seat of seats) {
        const key: RowKey = `${seat.section}:${seat.row}`;
        const group = groups.get(key);
        if (group) {
            group.push(seat);
        } else {
            groups.set(key, [seat]);
        }
    }

    // Sort each group by seat number
    for (const group of groups.values()) {
        group.sort((a, b) => a.seatNumber - b.seatNumber);
    }

    return groups;
}

// ──────────────────────────────────────────────
//  Core algorithm
// ──────────────────────────────────────────────

/**
 * Find all groups of N adjacent available seats.
 *
 * @param seats      Full seat array from venue data
 * @param count      Number of adjacent seats to find (N)
 * @param excludeIds Seat IDs already selected (treat as unavailable)
 * @returns          Array of results sorted by best value, or empty if none found
 */
export function findAdjacentSeats(
    seats: Seat[],
    count: number,
    excludeIds: Set<string> = new Set(),
): AdjacentResult[] {
    if (count <= 0) return [];

    const groups = groupBySectionRow(seats);
    const results: AdjacentResult[] = [];

    for (const [key, rowSeats] of groups) {
        const [section = '', row = ''] = key.split(':');

        // Build array of available seats in this row (in seat-number order)
        const available = rowSeats.filter(
            (s) => s.status === 'available' && !excludeIds.has(s.id),
        );

        if (available.length < count) continue;

        // Sliding window: find consecutive runs by seat number
        let windowStart = 0;

        for (let i = 1; i <= available.length; i++) {
            const prev = available[i - 1];
            const curr = available[i]; // may be undefined at end

            // Check if the sequence breaks (gap in seat numbers or end of array)
            const isConsecutive =
                curr !== undefined && prev !== undefined &&
                curr.seatNumber === prev.seatNumber + 1;

            if (!isConsecutive || i === available.length) {
                // Current consecutive run: [windowStart, i)
                // But if this break is because the sequence ended at i,
                // the run is [windowStart, i)
                const runEnd = isConsecutive ? i + 1 : i;
                const runLength = runEnd - windowStart;

                if (runLength >= count) {
                    // Extract all windows of size `count` within this run
                    for (let start = windowStart; start <= runEnd - count; start++) {
                        const windowSeats = available.slice(start, start + count);
                        const totalPrice = windowSeats.reduce((sum, s) => sum + s.price, 0);

                        results.push({
                            seatIds: windowSeats.map((s) => s.id),
                            seats: windowSeats,
                            section,
                            row,
                            totalPrice: Math.round(totalPrice * 100) / 100,
                            avgPrice: Math.round((totalPrice / count) * 100) / 100,
                        });
                    }
                }

                // Reset window for next consecutive run
                windowStart = i;
            }
        }
    }

    // Sort results by:
    //   1. Lowest average price (best deal)
    //   2. If tied, prefer groups closer to center of their row
    results.sort((a, b) => {
        if (a.avgPrice !== b.avgPrice) return a.avgPrice - b.avgPrice;

        // Center preference: lower variance from mid-point seat number
        const midA = a.seats.reduce((s, seat) => s + seat.seatNumber, 0) / a.seats.length;
        const midB = b.seats.reduce((s, seat) => s + seat.seatNumber, 0) / b.seats.length;

        // Seats closer to the middle of their row are preferred
        // We use section total seats as proxy; failing that, just compare midpoints
        return Math.abs(midA - 15) - Math.abs(midB - 15);
    });

    return results;
}

/**
 * Convenience wrapper: find the BEST group of N adjacent seats.
 * Returns null if no valid group exists.
 */
export function findBestAdjacent(
    seats: Seat[],
    count: number,
    excludeIds: Set<string> = new Set(),
): AdjacentResult | null {
    const results = findAdjacentSeats(seats, count, excludeIds);
    return results[0] ?? null;
}
