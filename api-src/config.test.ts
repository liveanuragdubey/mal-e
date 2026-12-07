import { describe, expect, it } from 'vitest';
import { LIMITS, VISION_MODEL_DEFAULT } from '../src/config/app';
import names from '../src/catalog/core/names.json';
import { VISION_LIMITS, VISION_MODEL_DEFAULT as API_DEFAULT, effortFrom, hasKey, modelFrom } from './config';
import { CATALOG_IDS, IDENTIFY_SYSTEM, userTextFor } from './prompts';
import { DIAGNOSE_SAMPLES, IDENTIFY_SAMPLES, sampleFor } from './samples';
import { DiagnoseSchema, IdentifySchema } from './schemas';

describe('config copy', () => {
  it('matches src/config/app.ts', () => {
    expect(API_DEFAULT).toBe(VISION_MODEL_DEFAULT);
    expect(VISION_LIMITS.photoPerUserDay).toBe(LIMITS.photoPerUserDay);
    expect(VISION_LIMITS.photoAllDay).toBe(LIMITS.photoAllDay);
    expect(VISION_LIMITS.visionMaxBase64).toBe(LIMITS.visionMaxBase64);
  });

  it('reads the model, the effort and the key from the environment', () => {
    expect(modelFrom({})).toBe(VISION_MODEL_DEFAULT);
    expect(modelFrom({ VISION_MODEL: ' claude-sonnet-5-5 ' })).toBe('claude-sonnet-5-5');
    expect(effortFrom({})).toBe('medium');
    expect(effortFrom({ VISION_EFFORT: 'HIGH' })).toBe('high');
    expect(effortFrom({ VISION_EFFORT: 'nope' })).toBe('medium');
    expect(hasKey({})).toBe(false);
    expect(hasKey({ ANTHROPIC_API_KEY: '  ' })).toBe(false);
    expect(hasKey({ ANTHROPIC_API_KEY: 'k' })).toBe(true);
  });
});

describe('samples and prompts', () => {
  it('two samples per task, each valid against its schema, with catalogue ids that exist', () => {
    expect(IDENTIFY_SAMPLES).toHaveLength(2);
    expect(DIAGNOSE_SAMPLES).toHaveLength(2);
    for (const s of IDENTIFY_SAMPLES) {
      expect(IdentifySchema.safeParse(s).success).toBe(true);
      for (const c of s.candidates) if (c.catalogId) expect(CATALOG_IDS.has(c.catalogId)).toBe(true);
      expect(s.note).toMatch(/^Sample answer/);
    }
    for (const s of DIAGNOSE_SAMPLES) {
      expect(DiagnoseSchema.safeParse(s).success).toBe(true);
      expect(s.summary).toMatch(/^Sample answer/);
      expect(s.safety.length).toBeGreaterThan(0);
    }
  });

  it('the pick depends on the image length and covers both samples', () => {
    expect(sampleFor('identify', 1000)).toBe(sampleFor('identify', 1000));
    const seen = new Set<unknown>();
    for (let n = 1; n < 50; n++) seen.add(sampleFor('diagnose', n));
    expect(seen.size).toBe(2);
  });

  it('the identify prompt lists every catalogue id', () => {
    expect(CATALOG_IDS.size).toBe((names as unknown[]).length);
    for (const id of CATALOG_IDS) expect(IDENTIFY_SYSTEM).toContain(`${id} | `);
  });

  it('diagnose text carries the context, trimmed', () => {
    const t = userTextFor('diagnose', { plantName: 'Rose', city: 'Jaipur', season: 'summer', note: 'x'.repeat(900) });
    expect(t).toContain('Plant: Rose');
    expect(t).toContain('City: Jaipur');
    expect(t).toContain('Season: summer');
    expect(t).toContain('x'.repeat(500));
    expect(t).not.toContain('x'.repeat(501));
  });
});
