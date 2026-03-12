import { useEffect } from 'react';
import { useSeatStore, type Seat } from './store/useSeatStore';
import SeatCanvas from './components/SeatCanvas';
import SelectionSummary from './components/SelectionSummary';
import ToolBar from './components/ToolBar';
import './index.css';

function App() {
    const loadSeats = useSeatStore((s) => s.loadSeats);
    const darkMode = useSeatStore((s) => s.darkMode);

    // Load venue data on mount
    useEffect(() => {
        fetch('/venue.json')
            .then((res) => res.json())
            .then((data: Seat[]) => loadSeats(data))
            .catch((err) => console.error('Failed to load venue data:', err));
    }, [loadSeats]);

    // Apply dark mode class to document
    useEffect(() => {
        document.documentElement.classList.toggle('dark', darkMode);
    }, [darkMode]);

    return (
        <div className="app">
            <ToolBar />
            <main className="app-content">
                <SeatCanvas />
                <SelectionSummary />
            </main>
        </div>
    );
}

export default App;
