import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validatePlant } from './schema';

const root = join(__dirname, '../../..');
const fx = join(root, 'catalog-tools/fixtures');
const expected = JSON.parse(readFileSync(join(fx, 'expect.json'), 'utf8')) as Record<string, string | null>;

function plantsIn(dir: string): unknown[] {
  return readdirSync(dir).flatMap((e) => {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) return plantsIn(p);
    return e.endsWith('.json') ? (JSON.parse(readFileSync(p, 'utf8')) as unknown[]) : [];
  });
}

describe('catalog-tools/check.mjs', () => {
  it('--self-test passes', () => {
    const out = execFileSync('node', [join(root, 'catalog-tools/check.mjs'), '--self-test'], { encoding: 'utf8' });
    expect(out).toContain('all 9 fixtures behave');
  });

  it('validatePlant in schema.ts agrees with the plain-node rules on every per-plant fixture', () => {
    for (const p of plantsIn(join(fx, 'good'))) expect(validatePlant(p)).toEqual([]);
    // Faults that need more than one plant (duplicate id, id not in the list, shared text) are check.mjs only.
    for (const name of ['bad-missing-topic', 'bad-missing-hindi', 'bad-summer-gap', 'bad-safe-word', 'bad-chemical-flag']) {
      const faults = plantsIn(join(fx, name)).flatMap((p) => validatePlant(p));
      const want = expected[name]!;
      expect(faults.some((f) => want.includes(f.split(':')[0]!) || f.includes(want)), `${name}: ${faults.join('; ')}`).toBe(true);
    }
  });

  it('validatePlant does not let "safe" through in any form', () => {
    const p = plantsIn(join(fx, 'good'))[0] as { toxicity: { text: string } };
    for (const t of ['Safe around pets.', 'Generally safer than most.', 'For safety keep away.']) {
      expect(validatePlant({ ...p, toxicity: { ...p.toxicity, text: t } }).join(' ')).toContain('says "safe"');
    }
  });

  it('--total exits 1 when the count is off', () => {
    let code = 0;
    try { execFileSync('node', [join(root, 'catalog-tools/check.mjs'), join(fx, 'good'), '--total', '3'], { encoding: 'utf8' }); } catch (e) { code = (e as { status: number }).status; }
    expect(code).toBe(1);
    const ok = execFileSync('node', [join(root, 'catalog-tools/check.mjs'), join(fx, 'good'), '--total', '2'], { encoding: 'utf8' });
    expect(ok).toContain('2 plants checked, 0 faults');
  });
});
