// The demo's floor plan: a schematic of the demo home drawn here from the room order in
// docs/reference/demo-home.md (north at the top, room names only, no dimensions). It is shown in
// the demo while the demo profile has no plan picture of its own. The SVG is a drawn image asset,
// so its colours are literal; they match the tokens (ink lines, white rooms, leaf balconies).

const W = 400;
const H = 326;

type Room = { x: number; y: number; w: number; h: number; name: string; balcony?: boolean };

const ROOMS: Room[] = [
  // The three balconies along the north edge, deep enough for a pin under the name.
  { x: 20, y: 16, w: 140, h: 70, name: 'Living balcony', balcony: true },
  { x: 176, y: 16, w: 88, h: 70, name: 'Guest balcony', balcony: true },
  { x: 274, y: 16, w: 106, h: 70, name: 'Master balcony', balcony: true },
  // The rooms behind them.
  { x: 20, y: 86, w: 150, h: 110, name: 'Living-dining' },
  { x: 170, y: 86, w: 100, h: 110, name: 'Guest bedroom' },
  { x: 270, y: 86, w: 110, h: 110, name: 'Master bedroom' },
  // South side, west to east.
  { x: 20, y: 196, w: 60, h: 110, name: 'Foyer' },
  { x: 80, y: 196, w: 90, h: 110, name: 'Kitchen' },
  { x: 170, y: 196, w: 50, h: 60, name: 'Utility', balcony: true },
  { x: 270, y: 196, w: 55, h: 70, name: 'Wash' },
  { x: 325, y: 196, w: 55, h: 70, name: 'Wash' },
];

function roomSvg(r: Room): string {
  const fill = r.balcony ? '#DDF1E4' : '#FFFFFF';
  const size = r.w < 70 ? 10 : r.balcony ? 11 : 12;
  // North side: a balcony's name sits at its top, above its pin (DEMO_PLAN_POS), and the room behind
  // it has its name at its foot, below the plants clustered under the pin.
  const ty = r.y < 50 ? r.y + 15 : r.y < 100 ? r.y + r.h - 10 : r.y + r.h / 2 + 4;
  return (
    `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${fill}" stroke="#17402C" stroke-width="2"/>` +
    `<text x="${r.x + r.w / 2}" y="${ty}" font-size="${size}" text-anchor="middle" fill="#4F6E5D">${r.name}</text>`
  );
}

export function demoPlanSvg(): string {
  const doors =
    // Main door in the south wall of the foyer: a gap with a swing.
    `<rect x="36" y="303" width="28" height="6" fill="#E6F6EA"/>` +
    `<path d="M36 306 A28 28 0 0 1 64 278" fill="none" stroke="#4F6E5D" stroke-width="1.2"/>`;
  const north = `<g transform="translate(372 316)"><text x="0" y="0" font-size="11" font-weight="700" text-anchor="middle" fill="#17402C">N ↑</text></g>`;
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
 * Where the demo's spaces sit on the drawing, by the demo seed's space ids. The three balcony pins
 * run along the north edge, 88 px or more apart at 360 px wide (the drawing is then about 328 px,
 * 0.82 px a unit), each under its balcony's name, so its plants cluster just under it in the room behind.
 */
export const DEMO_PLAN_POS: Record<string, { x: number; y: number }> = {
  'living-balcony': { x: 90 / W, y: 58 / H },
  'guest-balcony': { x: 220 / W, y: 58 / H },
  'master-balcony': { x: 327 / W, y: 58 / H },
  'living-room': { x: 44 / W, y: 120 / H },
  'kitchen-window': { x: 125 / W, y: 222 / H },
};
