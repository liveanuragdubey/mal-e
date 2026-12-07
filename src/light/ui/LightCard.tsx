// The light card: hours of direct sun and the light class for each season, the current one first.
import type { City, LightObs, Ms, Space } from '../../domain/types';
import { seasonFor } from '../../catalog/core';
import { Card, Chip } from '../../ui';
import { spaceLight } from '../engine';
import { CLASS_WORDS, HONESTY, SEASON_NAME, SOURCE_WORDS, hoursText, seasonsFrom } from './text';

export function LightCard({ space, obs, city, now }: { space: Space; obs: LightObs[]; city: City; now: Ms }) {
  const current = seasonFor(city.zone, now);
  const own = obs.filter((o) => o.spaceId === space.id);
  const rows = seasonsFrom(current).map((season) => ({
    season,
    light: spaceLight(space, own, city, season, now),
    count: own.filter((o) => seasonFor(city.zone, o.at) === season).length,
  }));
  return (
    <Card className="light-card" data-testid="light-card">
      <h2 className="light-card__title">Sun through the year</h2>
      {space.facing == null && rows.every((r) => !r.light) ? (
        <p className="light-card__empty" data-testid="light-no-facing">
          Pick which way it faces to see its hours of sun, or add light photos.
        </p>
      ) : null}
      <ul className="light-seasons">
        {rows.map(({ season, light, count }) => (
          <li key={season} className="light-season" data-testid={`light-season-${season}`}>
            <div className="light-season__head">
              <span className="light-season__name">
                {SEASON_NAME[season]}
                {season === current ? <span className="light-season__now"> (now)</span> : null}
              </span>
              {light ? <Chip tone={light.cls === 'full-sun' || light.cls === 'part-sun' ? 'sun' : 'leaf'}>{CLASS_WORDS[light.cls]}</Chip> : null}
            </div>
            {light ? (
              <>
                <p className="light-season__hours" data-testid="light-hours">
                  {hoursText(light.hours)}
                </p>
                <p className="light-season__src" data-testid="light-source">
                  {SOURCE_WORDS[light.source]}
                </p>
              </>
            ) : (
              <p className="light-season__src">Not known yet</p>
            )}
            {count === 0 ? (
              <p className="light-season__ask" data-testid="light-ask">
                Add a light photo for {season}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="light-card__honest">{HONESTY}</p>
    </Card>
  );
}
