// The pieces that describe a space: the eight-point compass, the "where is the sun" helper and openness.
import { useState } from 'react';
import type { City, Facing, Space } from '../../domain/types';
import { useServices } from '../../data/core/services';
import { Button } from '../../ui';
import { facingFromSun, type SunWhere } from '../engine';
import { FACING_NAME, OPENNESS, SUN_WHERE } from './text';

// The compass laid out as a 3 x 3 grid with north at the top; the middle cell is empty.
const GRID: (Facing | null)[] = ['NW', 'N', 'NE', 'W', null, 'E', 'SW', 'S', 'SE'];

export function Compass({ value, onChange }: { value: Facing | null; onChange: (f: Facing) => void }) {
  return (
    <div className="light-compass" role="radiogroup" aria-label="Which way it faces">
      {GRID.map((f, i) =>
        f ? (
          <button
            key={f}
            type="button"
            role="radio"
            aria-checked={value === f}
            aria-label={FACING_NAME[f]}
            className={`light-compass__dir${value === f ? ' light-compass__dir--on' : ''}`}
            onClick={() => onChange(f)}
            data-testid={`facing-${f}`}
          >
            {f}
          </button>
        ) : (
          <span key={`c${i}`} className="light-compass__mid" aria-hidden="true">
            You
          </span>
        ),
      )}
    </div>
  );
}

/** "Not sure? Stand in the space facing out. Where is the sun right now?" */
export function FacingHelper({ city, onFacing }: { city: City | null; onFacing: (f: Facing) => void }) {
  const { clock } = useServices();
  const [said, setSaid] = useState<string | null>(null);
  const pick = (where: SunWhere, label: string) => {
    if (!city) {
      setSaid('Set your city in Settings first, then this helper can read the sun.');
      return;
    }
    const f = facingFromSun(clock.now(), city, where);
    if (!f) {
      setSaid('The sun is too low or down right now, so this helper cannot tell. Use the compass above, or try again in daylight.');
      return;
    }
    onFacing(f);
    setSaid(`Sun ${label.toLowerCase()}: this space faces ${FACING_NAME[f].toLowerCase()} (${f}). Change it on the compass if that looks wrong.`);
  };
  return (
    <div className="light-helper" data-testid="facing-helper">
      <p className="light-helper__ask">Not sure? Stand in the space facing out. Where is the sun right now?</p>
      <div className="light-helper__btns">
        {SUN_WHERE.map((w) => (
          <Button key={w.value} onClick={() => pick(w.value, w.label)} data-testid={`sun-${w.value}`}>
            {w.label}
          </Button>
        ))}
      </div>
      {said ? (
        <p className="light-helper__said" role="status" data-testid="facing-helper-said">
          {said}
        </p>
      ) : null}
    </div>
  );
}

export function OpennessPicker({ value, onChange }: { value: Space['openness']; onChange: (o: Space['openness']) => void }) {
  return (
    <div className="light-open" role="radiogroup" aria-label="How open it is">
      {OPENNESS.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={`light-open__opt${value === o.value ? ' light-open__opt--on' : ''}`}
          onClick={() => onChange(o.value)}
          data-testid={`openness-${o.value}`}
        >
          <span className="light-open__label">{o.label}</span>
          <span className="light-open__hint">{o.hint}</span>
        </button>
      ))}
    </div>
  );
}
