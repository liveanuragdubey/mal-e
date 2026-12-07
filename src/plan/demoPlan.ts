// The demo's floor plan: a schematic of the demo home drawn here from the room order in
// docs/reference/demo-home.md (north at the top, room names only, no dimensions). It is shown in
// the demo while the demo profile has no plan picture of its own. The SVG is a drawn image asset,
// so its colours are literal; they match the tokens (ink lines, white rooms, leaf balconies).

const W = 400;
const H = 380;

/** The drawing's own units; the plan scales it to the board's width. */
export const DEMO_PLAN_SIZE = { width: W, height: H } as const;

/** Where a room's name sits: at its top (balconies, above the pin), its middle, or its foot. */
type Place = 'top' | 'mid' | 'foot';
type Room = { x: number; y: number; w: number; h: number; name: string; balcony?: boolean; place: Place };

const ROOMS: Room[] = [
  // The three balconies along the north edge, deep enough for a two-line name with the pin under it.
  // The names match the demo seed's spaces (src/demo/seed.ts).
  { x: 20, y: 16, w: 140, h: 92, name: 'Living balcony', balcony: true, place: 'top' },
  { x: 176, y: 16, w: 88, h: 92, name: 'Guest room balcony', balcony: true, place: 'top' },
  { x: 274, y: 16, w: 106, h: 92, name: 'Master balcony', balcony: true, place: 'top' },
  // The rooms behind them, deep enough for two rows of plants under the pins; their names sit at the foot.
  { x: 20, y: 108, w: 150, h: 142, name: 'Living-dining', place: 'foot' },
  { x: 170, y: 108, w: 100, h: 142, name: 'Guest bedroom', place: 'foot' },
  { x: 270, y: 108, w: 110, h: 142, name: 'Master bedroom', place: 'foot' },
  // South side, west to east.
  { x: 20, y: 250, w: 60, h: 110, name: 'Foyer', place: 'mid' },
  { x: 80, y: 250, w: 90, h: 110, name: 'Kitchen', place: 'foot' },
  { x: 170, y: 250, w: 50, h: 60, name: 'Utility', balcony: true, place: 'mid' },
  { x: 270, y: 250, w: 55, h: 70, name: 'Wash', place: 'mid' },
  { x: 325, y: 250, w: 55, h: 70, name: 'Wash', place: 'mid' },
];

/** A generous width for system-ui text: 0.6 of the font size a character (real text runs narrower). */
const CHAR_EM = 0.6;
const textWidth = (s: string, size: number) => s.length * size * CHAR_EM;
// Rooms 100 units wide or less use 11, so "Guest bedroom" stays on one line at its foot, under the plants.
const fontSize = (r: Room) => (r.w < 70 ? 10 : r.balcony || r.w <= 100 ? 11 : 12);
const lineGap = (size: number) => Math.round(size * 1.2);

/** The room's name broken into lines that fit its width, a word at a time. */
function nameLines(r: Room): string[] {
  const size = fontSize(r);
  const room = r.w - 8;
  const lines: string[] = [];
  for (const word of r.name.split(' ')) {
    const last = lines[lines.length - 1];
    if (last !== undefined && textWidth(`${last} ${word}`, size) <= room) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** The first line's baseline. */
function firstBaseline(r: Room, lines: number): number {
  const size = fontSize(r);
  const block = (lines - 1) * lineGap(size);
  if (r.place === 'top') return r.y + 14;
  if (r.place === 'foot') return r.y + r.h - 10 - block;
  return r.y + r.h / 2 + 4 - block / 2;
}

export type NameBox = { name: string; x: number; y: number; w: number; h: number };

/** The box each drawn name takes, in drawing units (generous: wider and taller than the glyphs). */
function nameBox(r: Room): NameBox {
  const size = fontSize(r);
  const lines = nameLines(r);
  const base = firstBaseline(r, lines.length);
  const w = Math.max(...lines.map((l) => textWidth(l, size)));
  const top = base - size;
  const bottom = base + (lines.length - 1) * lineGap(size) + Math.ceil(size * 0.3);
  return { name: r.name, x: r.x + r.w / 2 - w / 2, y: top, w, h: bottom - top };
}

function roomSvg(r: Room): string {
  const fill = r.balcony ? '#DDF1E4' : '#FFFFFF';
  const size = fontSize(r);
  const lines = nameLines(r);
  const base = firstBaseline(r, lines.length);
  const cx = r.x + r.w / 2;
  const spans = lines.map((l, i) => `<tspan x="${cx}" y="${base + i * lineGap(size)}">${l}</tspan>`).join('');
  return (
    `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${fill}" stroke="#17402C" stroke-width="2"/>` +
    `<text font-size="${size}" text-anchor="middle" fill="#4F6E5D">${spans}</text>`
  );
}

export function demoPlanSvg(): string {
  const doors =
    // Main door in the south wall of the foyer: a gap with a swing.
    `<rect x="36" y="357" width="28" height="6" fill="#E6F6EA"/>` +
    `<path d="M36 360 A28 28 0 0 1 64 332" fill="none" stroke="#4F6E5D" stroke-width="1.2"/>`;
  const north = `<g transform="translate(372 370)"><text x="0" y="0" font-size="11" font-weight="700" text-anchor="middle" fill="#17402C">N ↑</text></g>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="system-ui, sans-serif">` +
    `<rect width="${W}" height="${H}" fill="#E6F6EA"/>` +
    ROOMS.map(roomSvg).join('') +
    doors +
    north +
    `</svg>`
  );
}

/** The demo plan as an image address. */
export const DEMO_PLAN_URL = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(demoPlanSvg());

/**
 * Every drawn name's box as fractions of the drawing (x, y, w, h from 0 to 1). The plan screen lays
 * an invisible box over each one (`plan-name-box`), so a check can measure pins against the names.
 */
export const DEMO_NAME_BOXES: NameBox[] = ROOMS.map(nameBox).map((b) => ({ name: b.name, x: b.x / W, y: b.y / H, w: b.w / W, h: b.h / H }));

/**
 * Where the demo's spaces sit on the drawing, by the demo seed's space ids. The three balcony pins
 * run along the north edge, 88 px or more apart at 360 px wide (the drawing is then about 326 px,
 * 0.815 px a unit), each under its balcony's name with air between the pin and the name, so its
 * plants cluster just under it in the room behind.
 */
export const DEMO_PLAN_POS: Record<string, { x: number; y: number }> = {
  'living-balcony': { x: 90 / W, y: 82 / H },
  'guest-balcony': { x: 220 / W, y: 82 / H },
  'master-balcony': { x: 327 / W, y: 82 / H },
  'living-room': { x: 44 / W, y: 150 / H },
  'kitchen-window': { x: 125 / W, y: 284 / H },
};
