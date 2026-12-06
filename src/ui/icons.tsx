// Line icons drawn in currentColor, so colour always comes from tokens.
import type { ReactElement } from 'react';

type P = { size?: number };
const base = (size: number) => ({ width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true as const, focusable: 'false' as const });

export function IconToday({ size = 24 }: P): ReactElement {
  return (
    <svg {...base(size)}>
      <circle cx="12" cy="12" r="5" fill="currentColor" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
export function IconGarden({ size = 24 }: P): ReactElement {
  return (
    <svg {...base(size)}>
      <path d="M12 21V11M12 13c-5 0-7-3-7-7 4 0 7 2 7 7zM12 16c5 0 7-3 7-7-4 0-7 2-7 7z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}
export function IconSearch({ size = 24 }: P): ReactElement {
  return (
    <svg {...base(size)}>
      <circle cx="11" cy="11" r="6" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M16 16l5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
export function IconCamera({ size = 24 }: P): ReactElement {
  return (
    <svg {...base(size)}>
      <rect x="3" y="7" width="18" height="13" rx="3" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="13.5" r="3.5" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M8 7l1.5-3h5L16 7" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}
export function IconImage({ size = 24 }: P): ReactElement {
  return (
    <svg {...base(size)}>
      <rect x="3" y="4" width="18" height="16" rx="3" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="9" cy="10" r="2" fill="currentColor" />
      <path d="M4 18l5-5 4 4 3-3 4 4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}
export function IconMenu({ size = 24 }: P): ReactElement {
  return (
    <svg {...base(size)}>
      <path d="M3 6h18M3 12h18M3 18h12" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}
export function IconBack({ size = 24 }: P): ReactElement {
  return (
    <svg {...base(size)}>
      <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
export function IconClose({ size = 24 }: P): ReactElement {
  return (
    <svg {...base(size)}>
      <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}
export function IconLeaf({ size = 24 }: P): ReactElement {
  return (
    <svg {...base(size)}>
      <path d="M12 21c-1-6 1-10 7-13M12 21c1-7-2-11-7-14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="18" cy="7" r="3.2" fill="currentColor" />
      <circle cx="6" cy="6.5" r="3.2" fill="currentColor" opacity="0.6" />
    </svg>
  );
}
