// Check 4 (the ceilings): the numbers in firestore.rules must be the ones in LIMITS (src/config/app.ts).
// Plain file reads, no emulator: `npx vitest run --project rules tests-rules/limits.test.ts` runs it alone.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LIMITS } from '../src/config/app';

const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');

/** The value a constant function returns: `function NAME() { return 8; }`. */
function constant(name: string): string {
  const m = rules.match(new RegExp(`function\\s+${name}\\(\\)\\s*\\{\\s*return\\s+([^;]+?)\\s*;\\s*\\}`));
  if (!m?.[1]) throw new Error(`firestore.rules has no function ${name}()`);
  return m[1];
}
const num = (name: string) => Number(constant(name));

describe('firestore.rules and LIMITS agree', () => {
  it('the daily meter ceilings', () => {
    expect(num('PER_USER')).toBe(LIMITS.photoPerUserDay);
    expect(num('ALL')).toBe(LIMITS.photoAllDay);
  });

  it('the text lengths of posts and comments', () => {
    expect(num('POST_TEXT')).toBe(LIMITS.postText);
    expect(num('COMMENT_TEXT')).toBe(LIMITS.commentText);
  });

  it('the photo size ceiling sits a little above what save() produces', () => {
    expect(num('PHOTO_BYTES')).toBe(320_000);
    expect(num('PHOTO_BYTES')).toBeGreaterThanOrEqual(LIMITS.photoMaxBytes);
  });

  it('the slot pattern allows exactly slots 0 to photosPerUser - 1', () => {
    const pattern = constant('PHOTO_SLOT').replace(/^'|'$/g, '');
    const slot = new RegExp(`^asha${pattern}$`);
    for (let n = 0; n < LIMITS.photosPerUser; n++) expect(slot.test(`asha_${n}`), `asha_${n}`).toBe(true);
    for (const id of [`asha_${LIMITS.photosPerUser}`, 'asha_00', 'asha_-1', 'asha_x', 'asha_100']) expect(slot.test(id), id).toBe(false);
  });

  it('the meters use the same epoch day as src/domain/dates.ts', () => {
    expect(constant('today')).toBe('string(int(request.time.toMillis() / 86400000))');
  });

  it('the rules are version 2 (collection-group rules need it)', () => {
    expect(rules).toMatch(/^rules_version = '2';/m);
  });
});
