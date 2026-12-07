// Tiny drawn thumbnails for the demo: SVG data URLs, never photos of real homes. Each is a flat
// drawing (a pot with leaves, a sky strip for a light photo, a leaf with a spot for a health check)
// in the app's own colours, a few hundred bytes each.

const svg = (body: string) =>
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">${body}</svg>`);

const POT = '<path d="M20 42h24l-3 16H23z" fill="#D9774B"/><rect x="18" y="38" width="28" height="6" rx="2" fill="#C2653C"/>';

/** The leaf shapes the demo plants are drawn with. */
export type LeafStyle = 'heart' | 'blade' | 'palm' | 'lily' | 'fern' | 'arrow' | 'flower';

const LEAVES: Record<LeafStyle, string> = {
  heart:
    '<path d="M32 38c-10-4-14-12-8-18 4-4 8 0 8 4 0-4 4-8 8-4 6 6 2 14-8 18z" fill="#2F8F5B"/><path d="M18 36c-6-2-8-8-4-11 3-2 5 0 5 2" fill="#27B368"/><path d="M46 36c6-2 8-8 4-11-3-2-5 0-5 2" fill="#27B368"/>',
  blade:
    '<path d="M26 40c-2-12 0-24 3-30 2 10 2 20 1 30z" fill="#2F8F5B"/><path d="M32 40c0-14 2-24 6-32 1 12 0 22-2 32z" fill="#4E9B4A"/><path d="M38 40c2-10 6-18 10-22-1 8-4 16-6 22z" fill="#27B368"/>',
  palm:
    '<path d="M32 40V14" stroke="#4E7A3A" stroke-width="2"/><path d="M32 16c-8 0-14 4-18 10 6-2 12-4 18-6zM32 16c8 0 14 4 18 10-6-2-12-4-18-6zM32 22c-6 2-10 6-12 12 4-4 8-6 12-8zM32 22c6 2 10 6 12 12-4-4-8-6-12-8z" fill="#27B368"/>',
  lily:
    '<path d="M24 40c-6-8-6-18 0-24 4 8 4 16 2 24zM40 40c6-8 6-18 0-24-4 8-4 16-2 24z" fill="#2F8F5B"/><path d="M32 30c-3-6-2-12 0-16 2 4 3 10 0 16z" fill="#FFFFFF" stroke="#BFE5CC"/>',
  fern:
    '<path d="M32 40C26 30 18 26 12 26M32 40c6-10 14-14 20-14M32 40V12" stroke="#27B368" stroke-width="5" stroke-linecap="round" stroke-dasharray="2 3" fill="none"/>',
  arrow:
    '<path d="M22 38c-6-6-6-14 0-20l6 10zM42 38c6-6 6-14 0-20l-6 10z" fill="#7BC47F"/><path d="M32 36c-6-6-6-16 0-24 6 8 6 18 0 24z" fill="#F4A3B8"/>',
  flower:
    '<path d="M32 40V22" stroke="#2F8F5B" stroke-width="2"/><path d="M24 34c-4-2-6-6-4-8 3 0 5 3 6 6zM40 34c4-2 6-6 4-8-3 0-5 3-6 6z" fill="#2F8F5B"/><circle cx="32" cy="18" r="8" fill="#F0444F"/><circle cx="32" cy="18" r="2.5" fill="#FFC83D"/>',
};

/** A pot with the plant's leaves, on a page-green tile. */
export function plantThumb(style: LeafStyle): string {
  return svg(`<rect width="64" height="64" fill="#E6F6EA"/>${LEAVES[style]}${POT}`);
}

/** A light photo: a strip of northern sky over a railing; `direct` adds a low sun patch. */
export function lightThumb(mark: 'direct' | 'bright-shade' | 'shade'): string {
  const sky = mark === 'shade' ? '#C9D6CF' : '#DDEFF7';
  const sun = mark === 'direct' ? '<circle cx="54" cy="12" r="7" fill="#FFC83D"/><path d="M40 64l18-50 6 0v50z" fill="#FFE9A8" opacity="0.7"/>' : '';
  return svg(`<rect width="64" height="64" fill="${sky}"/>${sun}<rect y="40" width="64" height="24" fill="#B7C8BD"/><path d="M0 40h64M8 40v24M24 40v24M40 40v24M56 40v24" stroke="#4F6E5D" stroke-width="2"/>`);
}

/** A health check: one leaf, with a yellow patch (watering) or white dots (pests). */
export function healthThumb(kind: 'leaf' | 'yellow' | 'dots'): string {
  const mark =
    kind === 'yellow'
      ? '<ellipse cx="30" cy="36" rx="8" ry="6" fill="#E8D26A"/>'
      : kind === 'dots'
        ? '<circle cx="26" cy="30" r="2.5" fill="#FFFFFF"/><circle cx="34" cy="38" r="2.5" fill="#FFFFFF"/><circle cx="30" cy="44" r="2" fill="#FFFFFF"/>'
        : '';
  return svg(`<rect width="64" height="64" fill="#E6F6EA"/><path d="M14 52C14 26 30 10 52 10c0 24-14 42-38 42z" fill="#2F8F5B"/><path d="M16 50L48 14" stroke="#BFE5CC" stroke-width="1.5"/>${mark}`);
}

/** A post or listing picture: a plain object on a coloured tile. */
export function itemThumb(item: 'block' | 'pot' | 'bag' | 'sapling' | 'bottle' | 'shelf'): string {
  const body: Record<typeof item, string> = {
    block: '<rect x="14" y="24" width="36" height="22" rx="3" fill="#8A5A3B"/><path d="M14 30h36M14 38h36" stroke="#6E4630"/>',
    pot: '<path d="M18 22h28l-4 28H22z" fill="#D9774B"/><rect x="16" y="18" width="32" height="7" rx="2" fill="#C2653C"/>',
    bag: '<path d="M18 18h28l2 32H16z" fill="#6E8B4E"/><rect x="24" y="28" width="16" height="10" rx="2" fill="#E6F6EA"/>',
    sapling: `${LEAVES.blade.replace(/#2F8F5B/g, '#3E9A55')}${POT}`,
    bottle: '<rect x="26" y="10" width="12" height="8" fill="#4F6E5D"/><path d="M24 18h16l2 8v26H22V26z" fill="#C9A227"/><rect x="25" y="32" width="14" height="10" fill="#FFFFFF"/>',
    shelf: '<path d="M10 46h44M10 30h44" stroke="#8A5A3B" stroke-width="3"/><circle cx="20" cy="24" r="6" fill="#27B368"/><circle cx="34" cy="24" r="6" fill="#2F8F5B"/><circle cx="46" cy="40" r="6" fill="#27B368"/>',
  };
  return svg(`<rect width="64" height="64" fill="#DDF1E4"/>${body[item]}`);
}
