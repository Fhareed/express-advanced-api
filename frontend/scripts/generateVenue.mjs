#!/usr/bin/env node
import { writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = join(__dirname, '..', 'public');

const SECTIONS = [
    { name: 'A', col: 0, tier: 0, basePrice: 75 },
    { name: 'B', col: 1, tier: 0, basePrice: 95 },
    { name: 'C', col: 2, tier: 0, basePrice: 120 },
    { name: 'D', col: 3, tier: 0, basePrice: 95 },
    { name: 'E', col: 4, tier: 0, basePrice: 75 },
    { name: 'F', col: 0, tier: 1, basePrice: 50 },
    { name: 'G', col: 1, tier: 1, basePrice: 65 },
    { name: 'H', col: 2, tier: 1, basePrice: 85 },
    { name: 'I', col: 3, tier: 1, basePrice: 65 },
    { name: 'J', col: 4, tier: 1, basePrice: 50 },
];

const ROWS = 30, COLS = 50;
const PX = 12, PY = 12, GAP_X = 40, GAP_Y = 80, PAD_X = 80, PAD_Y = 100;

const seats = [];
let id = 1;

for (const sec of SECTIONS) {
    const sx = PAD_X + sec.col * (COLS * PX + GAP_X);
    const sy = PAD_Y + sec.tier * (ROWS * PY + GAP_Y);

    for (let r = 0; r < ROWS; r++) {
        const row = r < 26 ? String.fromCharCode(65 + r) : 'A' + String.fromCharCode(65 + r - 26);
        const priceMod = 1 - (r / ROWS) * 0.35;

        for (let s = 0; s < COLS; s++) {
            const rand = Math.random();
            let status = 'available';
            if (rand > 0.97) status = 'accessible';
            else if (rand > 0.93) status = 'vip';
            else if (rand > 0.85) status = 'reserved';

            seats.push({
                id: String(id++),
                x: sx + s * PX,
                y: sy + r * PY,
                section: sec.name,
                row,
                seatNumber: s + 1,
                price: Math.round(sec.basePrice * priceMod * 100) / 100,
                status,
            });
        }
    }
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'venue.json'), JSON.stringify(seats));
const kb = (Buffer.byteLength(JSON.stringify(seats)) / 1024).toFixed(0);
console.log(`Generated ${seats.length} seats → public/venue.json (${kb} KB)`);
