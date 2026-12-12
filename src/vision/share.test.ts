import { describe, expect, it, vi } from 'vitest';
import { getPlant, plantFromCare } from '../catalog/core';
import { SAMPLE_CARE } from '../catalog/core/aiGuideSample';
import type { Store } from '../data/core/store';
import { knownPlantId, sharePlant } from './share';

const plant = (botanical: string, common: string) => plantFromCare({ botanical, common }, SAMPLE_CARE)!;
const services = (store: Partial<Store>, uid: string | null = 'u1') => ({ store: store as Store, uid, clock: { now: () => 42 } });

describe('sharePlant', () => {
  it('writes the plant with who added it, and merges it into the catalogue', async () => {
    const put = vi.fn(async () => undefined);
    const p = plant('Ocimum kilimandscharicum', 'Kapoor tulsi (Camphor basil)');
    expect(await sharePlant(services({ put }), p)).toBe('ocimum-kilimandscharicum');
    expect(put).toHaveBeenCalledWith('catalogExtra', { ...p, by: 'u1', source: 'photo-ai', addedAt: 42 });
    expect(getPlant('ocimum-kilimandscharicum')?.english).toBe('Kapoor tulsi (Camphor basil)');
  });

  it('uses the plant already in the catalogue: the same id, or the same botanical name under another id', async () => {
    const put = vi.fn(async () => undefined);
    expect(await sharePlant(services({ put }), plant('Ocimum kilimandscharicum', 'Camphor basil'))).toBe('ocimum-kilimandscharicum');
    // Tulsi ships in the catalogue under the id "tulsi".
    const tulsi = getPlant('tulsi')!;
    expect(knownPlantId({ id: 'ocimum-tenuiflorum', botanical: tulsi.botanical.toUpperCase() })).toBe('tulsi');
    expect(knownPlantId({ id: 'nothing-like-it', botanical: 'Nothing likeit' })).toBeNull();
    expect(put).not.toHaveBeenCalled();
  });

  it('when another member added it first, the refused write gives way to their record', async () => {
    const theirs = { ...plant('Stephania erecta', 'Stephania'), english: 'Stephania (Potato plant)' };
    const store = { put: vi.fn(async () => Promise.reject(new Error('permission-denied'))), get: vi.fn(async () => theirs) };
    expect(await sharePlant(services(store as never), plant('Stephania erecta', 'Stephania'))).toBe('stephania-erecta');
    expect(getPlant('stephania-erecta')?.english).toBe('Stephania (Potato plant)');
  });

  it('fails when the write is refused and nothing is there, or with nobody signed in', async () => {
    const store = { put: vi.fn(async () => Promise.reject(new Error('offline'))), get: vi.fn(async () => null) };
    await expect(sharePlant(services(store as never), plant('Hoya kerrii', 'Sweetheart hoya'))).rejects.toThrow('offline');
    expect(getPlant('hoya-kerrii')).toBeNull();
    await expect(sharePlant(services({ put: vi.fn() }, null), plant('Hoya kerrii', 'Sweetheart hoya'))).rejects.toThrow('Sign in');
  });
});
