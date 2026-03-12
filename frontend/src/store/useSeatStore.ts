/**
 * useSeatStore — Zustand store for seat selection state management.
 *
 * Responsibilities:
 *   • Load venue data (seats array) from venue.json
 *   • Track which seats are selected (max 8)
 *   • Persist selection to localStorage and restore on reload
 *   • Compute subtotal from selected seats' prices
 *   • Provide actions: toggleSeat, clearSelection, selectMultiple
 *   • Dark mode toggle with persistence
 *
 * Design decisions:
 *   - Seat data is stored as a Map<string, Seat> for O(1) lookups by ID.
 *   - Selected seat IDs are stored as a Set<string> serialized to/from
 *     localStorage as a JSON array.
 *   - We separate "venue data" (immutable after load) from "UI state"
 *     (mutable) to keep renders minimal.
 */

import { create } from 'zustand';

// ──────────────────────────────────────────────
//  Types
// ──────────────────────────────────────────────

export type SeatStatus = 'available' | 'reserved' | 'vip' | 'accessible';

export interface Seat {
    id: string;
    x: number;
    y: number;
    section: string;
    row: string;
    seatNumber: number;
    price: number;
    status: SeatStatus;
}

export interface SeatStoreState {
    // ── Venue data ────────────────────────────────
    seats: Seat[];
    seatMap: Map<string, Seat>;
    isLoaded: boolean;

    // ── Selection state ───────────────────────────
    selectedIds: Set<string>;
    maxSelection: number;

    // ── UI state ──────────────────────────────────
    darkMode: boolean;
    focusedSeatId: string | null;

    // ── Computed ──────────────────────────────────
    subtotal: number;
    selectedSeats: Seat[];

    // ── Actions ───────────────────────────────────
    loadSeats: (seats: Seat[]) => void;
    toggleSeat: (id: string) => boolean;
    clearSelection: () => void;
    selectMultiple: (ids: string[]) => boolean;
    setFocusedSeat: (id: string | null) => void;
    toggleDarkMode: () => void;
}

// ──────────────────────────────────────────────
//  localStorage helpers
// ──────────────────────────────────────────────

const STORAGE_KEY = 'seating-map-selection';
const DARK_MODE_KEY = 'seating-map-dark-mode';

function loadPersistedSelection(): Set<string> {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return new Set<string>();
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
            return new Set<string>(parsed.filter((v): v is string => typeof v === 'string'));
        }
        return new Set<string>();
    } catch {
        return new Set<string>();
    }
}

function persistSelection(ids: Set<string>): void {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
    } catch {
        // localStorage may be full or unavailable — fail silently
    }
}

function loadPersistedDarkMode(): boolean {
    try {
        return localStorage.getItem(DARK_MODE_KEY) === 'true';
    } catch {
        return false;
    }
}

function persistDarkMode(enabled: boolean): void {
    try {
        localStorage.setItem(DARK_MODE_KEY, String(enabled));
    } catch {
        // fail silently
    }
}

// ──────────────────────────────────────────────
//  Derived state helpers
// ──────────────────────────────────────────────

function computeDerived(
    seatMap: Map<string, Seat>,
    selectedIds: Set<string>,
): { subtotal: number; selectedSeats: Seat[] } {
    const selectedSeats: Seat[] = [];
    let subtotal = 0;

    for (const id of selectedIds) {
        const seat = seatMap.get(id);
        if (seat) {
            selectedSeats.push(seat);
            subtotal += seat.price;
        }
    }

    // Sort by section → row → seat number for consistent display
    selectedSeats.sort((a, b) => {
        if (a.section !== b.section) return a.section.localeCompare(b.section);
        if (a.row !== b.row) return a.row.localeCompare(b.row);
        return a.seatNumber - b.seatNumber;
    });

    return { subtotal: Math.round(subtotal * 100) / 100, selectedSeats };
}

// ──────────────────────────────────────────────
//  Store
// ──────────────────────────────────────────────

export const useSeatStore = create<SeatStoreState>((set, get) => {
    const initialSelected = loadPersistedSelection();
    const initialDark = loadPersistedDarkMode();

    return {
        // ── Initial state ───────────────────────────
        seats: [],
        seatMap: new Map(),
        isLoaded: false,

        selectedIds: initialSelected,
        maxSelection: 8,

        darkMode: initialDark,
        focusedSeatId: null,

        subtotal: 0,
        selectedSeats: [],

        // ── Actions ─────────────────────────────────

        loadSeats: (seats: Seat[]) => {
            const seatMap = new Map<string, Seat>();
            for (const seat of seats) {
                seatMap.set(seat.id, seat);
            }

            // Validate persisted selection against loaded seats
            const { selectedIds } = get();
            const validIds = new Set<string>();
            for (const id of selectedIds) {
                const seat = seatMap.get(id);
                if (seat && seat.status === 'available') {
                    validIds.add(id);
                }
            }

            const derived = computeDerived(seatMap, validIds);
            persistSelection(validIds);

            set({
                seats,
                seatMap,
                isLoaded: true,
                selectedIds: validIds,
                ...derived,
            });
        },

        toggleSeat: (id: string): boolean => {
            const { seatMap, selectedIds, maxSelection } = get();
            const seat = seatMap.get(id);

            // Can only select available seats
            if (!seat || seat.status !== 'available') return false;

            const newSelected = new Set(selectedIds);

            if (newSelected.has(id)) {
                // Deselect
                newSelected.delete(id);
            } else {
                // Check max limit
                if (newSelected.size >= maxSelection) return false;
                newSelected.add(id);
            }

            const derived = computeDerived(seatMap, newSelected);
            persistSelection(newSelected);

            set({ selectedIds: newSelected, ...derived });
            return true;
        },

        clearSelection: () => {
            const { seatMap } = get();
            const empty = new Set<string>();
            const derived = computeDerived(seatMap, empty);
            persistSelection(empty);

            set({ selectedIds: empty, ...derived });
        },

        selectMultiple: (ids: string[]): boolean => {
            const { seatMap, selectedIds, maxSelection } = get();

            // Check if adding these would exceed max
            const newSelected = new Set(selectedIds);
            for (const id of ids) {
                const seat = seatMap.get(id);
                if (!seat || seat.status !== 'available') return false;
                newSelected.add(id);
            }

            if (newSelected.size > maxSelection) return false;

            const derived = computeDerived(seatMap, newSelected);
            persistSelection(newSelected);

            set({ selectedIds: newSelected, ...derived });
            return true;
        },

        setFocusedSeat: (id: string | null) => {
            set({ focusedSeatId: id });
        },

        toggleDarkMode: () => {
            const next = !get().darkMode;
            persistDarkMode(next);
            set({ darkMode: next });
        },
    };
});
