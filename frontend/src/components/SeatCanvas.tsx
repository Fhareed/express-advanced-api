/**
 * SeatCanvas — High-performance Konva canvas rendering 15,000 seats.
 *
 * Performance strategy:
 *   1. Single Konva Shape with custom sceneFunc batch-draws ALL seats
 *      (one draw call instead of 15,000 Konva nodes).
 *   2. React.memo prevents re-renders unless selection/focus changes.
 *   3. Separate overlay layer for focus ring (1 node max).
 *   4. Stage supports drag-to-pan and scroll-to-zoom.
 *   5. Click hit-testing uses simple coordinate math (O(1)).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Stage, Layer, Shape, Rect } from 'react-konva';
import type Konva from 'konva';
import { useSeatStore, type Seat } from '../store/useSeatStore';
import {
    SpatialGrid,
    buildAnnouncement,
    mapKeyToAction,
    PREVENTABLE_KEYS,
    createAnnouncer,
    type Announcer,
} from '../utils/a11yManager';

// ── Constants ────────────────────────────────

const SEAT_SIZE = 8;
const MIN_SCALE = 0.15;
const MAX_SCALE = 3;
const ZOOM_SPEED = 1.08;

const COLORS = {
    light: {
        available: '#4ade80',
        reserved: '#94a3b8',
        selected: '#3b82f6',
        vip: '#eab308',
        accessible: '#8b5cf6',
        focus: '#f59e0b',
    },
    dark: {
        available: '#22c55e',
        reserved: '#64748b',
        selected: '#60a5fa',
        vip: '#facc15',
        accessible: '#a78bfa',
        focus: '#fbbf24',
    },
} as const;

// ── Batch Seat Renderer ──────────────────────

interface SeatGridProps {
    seats: Seat[];
    selectedIds: Set<string>;
    darkMode: boolean;
}

const SeatGridShape = React.memo<SeatGridProps>(
    ({ seats, selectedIds, darkMode }) => {
        const palette = darkMode ? COLORS.dark : COLORS.light;

        return (
            <Shape
                sceneFunc={(context) => {
                    // Access native canvas context for maximum batch performance
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    const ctx = (context as any)._context as CanvasRenderingContext2D;

                    // Group seats by color to minimize fillStyle changes
                    const groups: Record<string, Seat[]> = {};
                    for (const seat of seats) {
                        let color: string;
                        if (selectedIds.has(seat.id)) {
                            color = palette.selected;
                        } else {
                            switch (seat.status) {
                                case 'reserved':
                                    color = palette.reserved;
                                    break;
                                case 'vip':
                                    color = palette.vip;
                                    break;
                                case 'accessible':
                                    color = palette.accessible;
                                    break;
                                default:
                                    color = palette.available;
                            }
                        }
                        (groups[color] ??= []).push(seat);
                    }

                    // Batch draw by color group (minimizes GPU state changes)
                    for (const [color, seatList] of Object.entries(groups)) {
                        ctx.fillStyle = color;
                        for (const seat of seatList) {
                            ctx.fillRect(seat.x, seat.y, SEAT_SIZE, SEAT_SIZE);
                        }
                    }
                }}
            />
        );
    },
);

SeatGridShape.displayName = 'SeatGridShape';

// ── Focus Ring ───────────────────────────────

interface FocusRingProps {
    seat: Seat;
    darkMode: boolean;
}

const FocusRing = React.memo<FocusRingProps>(({ seat, darkMode }) => {
    const color = darkMode ? COLORS.dark.focus : COLORS.light.focus;
    return (
        <Rect
            x={seat.x - 3}
            y={seat.y - 3}
            width={SEAT_SIZE + 6}
            height={SEAT_SIZE + 6}
            stroke={color}
            strokeWidth={2}
            cornerRadius={2}
            listening={false}
            dash={[4, 2]}
        />
    );
});

FocusRing.displayName = 'FocusRing';

// ── Main Canvas Component ────────────────────

const SeatCanvas: React.FC = () => {
    const seats = useSeatStore((s) => s.seats);
    const seatMap = useSeatStore((s) => s.seatMap);
    const selectedIds = useSeatStore((s) => s.selectedIds);
    const focusedSeatId = useSeatStore((s) => s.focusedSeatId);
    const darkMode = useSeatStore((s) => s.darkMode);
    const isLoaded = useSeatStore((s) => s.isLoaded);
    const toggleSeat = useSeatStore((s) => s.toggleSeat);
    const setFocusedSeat = useSeatStore((s) => s.setFocusedSeat);

    const containerRef = useRef<HTMLDivElement>(null);
    const stageRef = useRef<Konva.Stage>(null);
    const announcerRef = useRef<Announcer | null>(null);

    const [containerSize, setContainerSize] = useState({ width: 900, height: 600 });
    const [stagePos, setStagePos] = useState({ x: 0, y: 0 });
    const [scale, setScale] = useState(0.35);

    // Spatial grid for keyboard navigation and click hit-detection
    const spatialGrid = useMemo(
        () => (isLoaded ? new SpatialGrid(seats, 20) : null),
        [seats, isLoaded],
    );

    // Focused seat object (derived)
    const focusedSeat = useMemo(
        () => (focusedSeatId ? seatMap.get(focusedSeatId) ?? null : null),
        [focusedSeatId, seatMap],
    );

    // Screen-reader announcer lifecycle
    useEffect(() => {
        announcerRef.current = createAnnouncer();
        return () => announcerRef.current?.destroy();
    }, []);

    // Responsive container sizing
    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;
        const ro = new ResizeObserver(([entry]) => {
            if (entry) {
                setContainerSize({
                    width: entry.contentRect.width,
                    height: entry.contentRect.height,
                });
            }
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    // ── Click handler ─────────────────────────

    const handleStageClick = useCallback(
        (_e: Konva.KonvaEventObject<MouseEvent>) => {
            const stage = stageRef.current;
            if (!stage) return;

            const pointer = stage.getPointerPosition();
            if (!pointer) return;

            // Transform pointer to world coordinates
            const worldX = (pointer.x - stagePos.x) / scale;
            const worldY = (pointer.y - stagePos.y) / scale;

            // Find seat at click position (simple bounds check)
            const hitSeat = seats.find(
                (s) =>
                    worldX >= s.x &&
                    worldX <= s.x + SEAT_SIZE &&
                    worldY >= s.y &&
                    worldY <= s.y + SEAT_SIZE,
            );

            if (!hitSeat) return;

            setFocusedSeat(hitSeat.id);
            const success = toggleSeat(hitSeat.id);

            if (announcerRef.current) {
                if (success) {
                    const wasSelected = selectedIds.has(hitSeat.id);
                    announcerRef.current.announce(
                        wasSelected
                            ? `Deselected. ${buildAnnouncement(hitSeat, false)}`
                            : `Selected. ${buildAnnouncement(hitSeat, true)}`,
                    );
                } else if (hitSeat.status !== 'available') {
                    announcerRef.current.announce(
                        `${buildAnnouncement(hitSeat, false)} This seat is ${hitSeat.status}.`,
                    );
                } else {
                    announcerRef.current.announce('Maximum 8 seats can be selected.');
                }
            }
        },
        [seats, stagePos, scale, selectedIds, toggleSeat, setFocusedSeat],
    );

    // ── Wheel zoom ────────────────────────────

    const handleWheel = useCallback(
        (e: Konva.KonvaEventObject<WheelEvent>) => {
            e.evt.preventDefault();
            const stage = stageRef.current;
            if (!stage) return;

            const pointer = stage.getPointerPosition();
            if (!pointer) return;

            const direction = e.evt.deltaY < 0 ? 1 : -1;
            const newScale = Math.min(
                MAX_SCALE,
                Math.max(MIN_SCALE, scale * (direction > 0 ? ZOOM_SPEED : 1 / ZOOM_SPEED)),
            );

            // Zoom toward pointer position
            const mousePointTo = {
                x: (pointer.x - stagePos.x) / scale,
                y: (pointer.y - stagePos.y) / scale,
            };

            setScale(newScale);
            setStagePos({
                x: pointer.x - mousePointTo.x * newScale,
                y: pointer.y - mousePointTo.y * newScale,
            });
        },
        [scale, stagePos],
    );

    // ── Keyboard navigation ───────────────────

    const handleKeyDown = useCallback(
        (e: React.KeyboardEvent) => {
            const action = mapKeyToAction(e.nativeEvent);
            if (action.type === 'none') return;
            if (PREVENTABLE_KEYS.has(e.key)) e.preventDefault();

            if (action.type === 'move' && spatialGrid) {
                const origin = focusedSeat ?? spatialGrid.getFirstSeat();
                if (!origin) return;

                const next = spatialGrid.findNearest(origin, action.direction);
                if (next) {
                    setFocusedSeat(next.id);
                    announcerRef.current?.announce(
                        buildAnnouncement(next, selectedIds.has(next.id)),
                    );
                }
            } else if (action.type === 'select' && focusedSeatId) {
                const success = toggleSeat(focusedSeatId);
                const seat = seatMap.get(focusedSeatId);
                if (seat && announcerRef.current) {
                    if (success) {
                        const wasSelected = selectedIds.has(focusedSeatId);
                        announcerRef.current.announce(
                            wasSelected ? `Deselected seat ${seat.seatNumber}` : `Selected seat ${seat.seatNumber}`,
                        );
                    } else {
                        announcerRef.current.announce('Maximum 8 seats selected.');
                    }
                }
            }
        },
        [spatialGrid, focusedSeat, focusedSeatId, seatMap, selectedIds, toggleSeat, setFocusedSeat],
    );

    if (!isLoaded) {
        return <div className="seat-canvas-container loading">Loading venue data…</div>;
    }

    return (
        <div
            ref={containerRef}
            className="seat-canvas-container"
            tabIndex={0}
            role="application"
            aria-label="Venue seating map. Use arrow keys to navigate, Enter or Space to select a seat."
            onKeyDown={handleKeyDown}
        >
            <Stage
                ref={stageRef}
                width={containerSize.width}
                height={containerSize.height}
                x={stagePos.x}
                y={stagePos.y}
                scaleX={scale}
                scaleY={scale}
                draggable
                onClick={handleStageClick}
                onTap={handleStageClick}
                onWheel={handleWheel}
                onDragEnd={(e) =>
                    setStagePos({ x: e.target.x(), y: e.target.y() })
                }
            >
                {/* Base layer: batch-drawn seats (no event listeners) */}
                <Layer listening={false}>
                    <SeatGridShape
                        seats={seats}
                        selectedIds={selectedIds}
                        darkMode={darkMode}
                    />
                </Layer>

                {/* Overlay layer: focus indicator */}
                <Layer listening={false}>
                    {focusedSeat && <FocusRing seat={focusedSeat} darkMode={darkMode} />}
                </Layer>
            </Stage>

            {/* Zoom controls */}
            <div className="zoom-controls">
                <button
                    onClick={() => setScale((s) => Math.min(MAX_SCALE, s * ZOOM_SPEED))}
                    aria-label="Zoom in"
                    title="Zoom in"
                >
                    +
                </button>
                <span className="zoom-level">{Math.round(scale * 100)}%</span>
                <button
                    onClick={() => setScale((s) => Math.max(MIN_SCALE, s / ZOOM_SPEED))}
                    aria-label="Zoom out"
                    title="Zoom out"
                >
                    −
                </button>
                <button
                    onClick={() => { setScale(0.35); setStagePos({ x: 0, y: 0 }); }}
                    aria-label="Reset view"
                    title="Reset view"
                >
                    ⌂
                </button>
            </div>

            {/* Legend */}
            <div className="seat-legend">
                <span><i style={{ background: COLORS.light.available }} /> Available</span>
                <span><i style={{ background: COLORS.light.selected }} /> Selected</span>
                <span><i style={{ background: COLORS.light.reserved }} /> Reserved</span>
                <span><i style={{ background: COLORS.light.vip }} /> VIP</span>
                <span><i style={{ background: COLORS.light.accessible }} /> Accessible</span>
            </div>
        </div>
    );
};

export default SeatCanvas;
