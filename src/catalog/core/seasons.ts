// The season rule: by month, per climate zone. Months are local time.
import type { Season, Zone } from '../../domain/types';

const S = 'summer', M = 'monsoon', A = 'autumn', W = 'winter';
// Index 0 is January.
const BY_ZONE: Record<Zone, readonly Season[]> = {
  'north-plains': [W, W, S, S, S, S, M, M, M, A, A, W],
  'west-arid': [W, W, S, S, S, S, M, M, M, A, A, W],
  'coastal-humid': [W, W, S, S, S, M, M, M, M, M, A, W],
  'east-humid': [W, W, S, S, S, M, M, M, M, M, A, W],
  deccan: [W, W, S, S, S, M, M, M, M, A, A, W],
  hills: [W, W, W, S, S, S, M, M, M, A, W, W],
};

/** The season in a zone on a date (a Date or epoch milliseconds). */
export function seasonFor(zone: Zone, date: Date | number): Season {
  const d = typeof date === 'number' ? new Date(date) : date;
  return BY_ZONE[zone][d.getMonth()]!;
}
