import React, { useState } from 'react';
import { useSeatStore } from '../store/useSeatStore';
import { findBestAdjacent } from '../utils/adjacentSeats';

const ToolBar: React.FC = () => {
    const darkMode = useSeatStore((s) => s.darkMode);
    const toggleDarkMode = useSeatStore((s) => s.toggleDarkMode);
    const seats = useSeatStore((s) => s.seats);
    const selectedIds = useSeatStore((s) => s.selectedIds);
    const selectMultiple = useSeatStore((s) => s.selectMultiple);
    const clearSelection = useSeatStore((s) => s.clearSelection);

    const [adjCount, setAdjCount] = useState(2);
    const [adjMessage, setAdjMessage] = useState('');

    const handleFindAdjacent = () => {
        const result = findBestAdjacent(seats, adjCount, selectedIds);
        if (result) {
            clearSelection();
            const success = selectMultiple(result.seatIds);
            if (success) {
                setAdjMessage(
                    `Found ${adjCount} seats in Section ${result.section}, Row ${result.row} — $${result.totalPrice.toFixed(2)} total`,
                );
            } else {
                setAdjMessage('Could not select — max 8 seats exceeded.');
            }
        } else {
            setAdjMessage(`No ${adjCount} adjacent available seats found.`);
        }

        setTimeout(() => setAdjMessage(''), 5000);
    };

    return (
        <header className="toolbar">
            <div className="toolbar-left">
                <h1>🎭 Event Seating Map</h1>
            </div>

            <div className="toolbar-center">
                <label htmlFor="adj-count" className="adj-label">
                    Find
                </label>
                <input
                    id="adj-count"
                    type="number"
                    min={1}
                    max={8}
                    value={adjCount}
                    onChange={(e) => setAdjCount(Math.max(1, Math.min(8, Number(e.target.value))))}
                    className="adj-input"
                    aria-label="Number of adjacent seats"
                />
                <span className="adj-label">adjacent seats</span>
                <button className="btn-find" onClick={handleFindAdjacent}>
                    Find Best
                </button>
                {adjMessage && (
                    <span className="adj-message" role="alert">
                        {adjMessage}
                    </span>
                )}
            </div>

            <div className="toolbar-right">
                <button
                    className="btn-dark-mode"
                    onClick={toggleDarkMode}
                    aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
                    title={darkMode ? 'Light mode' : 'Dark mode'}
                >
                    {darkMode ? '☀️' : '🌙'}
                </button>
            </div>
        </header>
    );
};

export default ToolBar;
