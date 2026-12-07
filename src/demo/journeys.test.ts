// The journeys in e2e/core use only test ids that the screens render (CLAUDE.md "Test ids"), so a renamed
// id fails here, in a unit test, before the integrator's browser run.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const JOURNEYS = ['main', 'planned', 'light', 'sheets'];

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) sourceFiles(p, out);
    else if (/\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !p.includes(`${join('src', 'demo')}`)) out.push(p);
  }
  return out;
}

const src = sourceFiles(resolve(root, 'src')).map((f) => readFileSync(f, 'utf8')).join('\n');
const literal = new Set([...src.matchAll(/(?:data-testid|testId)=["']([^"']+)["']/g)].map((m) => m[1]!));
const prefixes = [...src.matchAll(/(?:data-testid|testid)=\{`([^`$]*)\$\{/gi)].map((m) => m[1]!).filter(Boolean);
// PhotoPicker builds act-take-, act-choose-, input-camera- and input-library- from its testId prop.
const pickerIds = [...src.matchAll(/<PhotoPicker[^>]*testId="([^"]+)"/g)].map((m) => m[1]!);

function known(id: string): boolean {
  if (literal.has(id)) return true;
  if (/^(act-take|act-choose|input-camera|input-library)-/.test(id)) return pickerIds.includes(id.replace(/^(act-take|act-choose|input-camera|input-library)-/, ''));
  return prefixes.some((p) => id.startsWith(p) && id.length > p.length);
}

type Step = Record<string, unknown>;

describe('the core journeys (R-40)', () => {
  it.each(JOURNEYS)('%s.json parses, opens the demo and names only test ids the app renders', (name) => {
    const j = JSON.parse(readFileSync(resolve(root, `e2e/core/${name}.json`), 'utf8')) as { steps: Step[]; dir?: string };
    expect(j.steps.length).toBeGreaterThan(5);
    expect(String(j.steps[0]!.goto)).toMatch(/demo=1/);
    const text = JSON.stringify(j.steps);
    const ids = [...text.matchAll(/data-testid=\\"([^\\"]+)\\"/g)].map((m) => m[1]!);
    expect(ids.length).toBeGreaterThan(3);
    const unknown = [...new Set(ids)].filter((id) => !known(id));
    expect(unknown).toEqual([]);
    // Every goto stays in the demo.
    for (const s of j.steps) if (typeof s.goto === 'string') expect(s.goto).toMatch(/demo=1/);
    expect(j.steps.at(-1)).toEqual({ noConsoleErrors: true });
  });

  it('main.json adds a plant in neither seed, reloads, sees the count go up, and moves the clock before watering', () => {
    const j = JSON.parse(readFileSync(resolve(root, 'e2e/core/main.json'), 'utf8')) as { steps: Step[] };
    const at = (pred: (s: Step) => boolean) => j.steps.findIndex(pred);
    const add = at((s) => s.tap === '[data-testid="act-add-garden"]');
    const reload = at((s) => s.reload === true);
    const before = at((s) => s.expect === '7 plants at home, 2 planned.');
    const after = at((s) => s.expect === '8 plants at home, 2 planned.');
    const clock = at((s) => s.clock === '+4d');
    const water = at((s) => s.tap === '[data-testid="act-log-water"]');
    expect(before).toBeGreaterThan(0);
    expect(add).toBeGreaterThan(before);
    expect(reload).toBeGreaterThan(add);
    expect(after).toBeGreaterThan(reload);
    expect(clock).toBeGreaterThan(after);
    expect(water).toBeGreaterThan(clock);
    const search = j.steps.find((s) => s.fill === '[data-testid="input-plant-search"]')!;
    expect(['tulsi', 'money plant', 'snake plant']).not.toContain(search.text);
  });

  it('offline.mjs exists for the integrator', () => {
    const s = readFileSync(resolve(root, 'e2e/core/offline.mjs'), 'utf8');
    expect(s).toContain('setOffline(true)');
    expect(s).toContain('screen-today');
  });
});
