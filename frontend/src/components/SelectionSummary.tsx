import React from 'react';
import { useSeatStore } from '../store/useSeatStore';

const SelectionSummary: React.FC = () => {
    const selectedSeats = useSeatStore((s) => s.selectedSeats);
    const subtotal = useSeatStore((s) => s.subtotal);
    const maxSelection = useSeatStore((s) => s.maxSelection);
    const clearSelection = useSeatStore((s) => s.clearSelection);

    return (
        <aside className="selection-summary" aria-label="Selection summary">
            <h2>
                Your Seats
                <span className="seat-count">
                    {selectedSeats.length}/{maxSelection}
                </span>
            </h2>

            {selectedSeats.length === 0 ? (
                <p className="empty-message">
                    Click or use keyboard to select up to {maxSelection} seats.
                </p>
            ) : (
                <>
                    <ul className="selected-list">
                        {selectedSeats.map((seat) => (
                            <li key={seat.id}>
                                <div className="seat-info">
                                    <span className="seat-label">
                                        Sec {seat.section} · Row {seat.row} · Seat {seat.seatNumber}
                                    </span>
                                    <span className="seat-price">${seat.price.toFixed(2)}</span>
                                </div>
                            </li>
                        ))}
                    </ul>

                    <div className="summary-footer">
                        <div className="subtotal">
                            <span>Subtotal</span>
                            <strong>${subtotal.toFixed(2)}</strong>
                        </div>
                        <button className="btn-clear" onClick={clearSelection}>
                            Clear All
                        </button>
                        <button
                            className="btn-checkout"
                            onClick={() => {
                                alert(
                                    `🎉 Order Confirmed!\n\n${selectedSeats.length} seat(s) — $${subtotal.toFixed(2)}\n\n${selectedSeats.map((s) => `Sec ${s.section} · Row ${s.row} · Seat ${s.seatNumber}`).join('\n')}\n\nThank you for your purchase!`,
                                );
                                clearSelection();
                            }}
                        >
                            Checkout →
                        </button>
                    </div>
                </>
            )}
        </aside>
    );
};

export default SelectionSummary;
