// The catalogue in memory: name rows for all listed plants, the plants that have data files, admin extras
// and photos. Pure: createCatalog takes the loaded modules, so tests can pass their own.
import type { AnyPlant, CatalogPhoto, CatalogPlant, PlantName, PlantStub } from './schema';
import { buildIndex, runSearch, type SearchHit } from './search';

/** What import.meta.glob(..., { eager: true }) returns for JSON: path -> module with the array as default. */
export type DataModules = Record<string, unknown>;

function plantsOf(mod: unknown): CatalogPlant[] {
  const arr = mod && typeof mod === 'object' && 'default' in mod ? (mod as { default: unknown }).default : mod;
  return Array.isArray(arr) ? (arr as CatalogPlant[]) : [];
}

export function createCatalog(names: readonly PlantName[], modules: DataModules) {
  const data = new Map<string, CatalogPlant>();
  for (const path of Object.keys(modules).sort()) {
    for (const p of plantsOf(modules[path])) if (p && typeof p.id === 'string') data.set(p.id, p);
  }
  const listed = new Map(names.map((n) => [n.id, n]));
  let extras = new Map<string, CatalogPlant>();
  let photos: Record<string, CatalogPhoto> = {};
  let index = buildIndex(names);

  const rebuild = () => {
    const rows: PlantName[] = [...names];
    for (const p of extras.values()) if (!listed.has(p.id)) rows.push(p);
    // An extra that shares a listed id refreshes its names in search too.
    index = buildIndex(rows.map((r) => extras.get(r.id) ?? data.get(r.id) ?? r));
  };
  rebuild();

  function getPlant(id: string): AnyPlant | null {
    const p = data.get(id) ?? extras.get(id);
    if (p) return p;
    const n = listed.get(id);
    return n ? ({ ...n, stub: true } satisfies PlantStub) : null;
  }

  return {
    /** Plants with full data: bundled data files first (list order), then admin extras. Stubs are never included. */
    allPlants(): CatalogPlant[] {
      const out: CatalogPlant[] = [];
      for (const n of names) {
        const p = data.get(n.id) ?? extras.get(n.id);
        if (p) out.push(p);
      }
      for (const p of data.values()) if (!listed.has(p.id)) out.push(p);
      for (const p of extras.values()) if (!listed.has(p.id) && !data.has(p.id)) out.push(p);
      return out;
    },
    getPlant,
    searchPlants(q: string, limit = 20): SearchHit<AnyPlant>[] {
      return runSearch(index, q, limit, getPlant);
    },
    /** Merge admin-written plants (catalogExtra) into the catalogue and search. A bundled data file wins over an extra. */
    registerExtra(plants: readonly CatalogPlant[]): void {
      const next = new Map(extras);
      for (const p of plants) if (p && typeof p.id === 'string' && !data.has(p.id)) next.set(p.id, p);
      extras = next;
      rebuild();
    },
    registerPhotos(map: Record<string, CatalogPhoto>): void {
      photos = { ...photos, ...map };
    },
    photoFor(id: string): CatalogPhoto | null {
      const p = photos[id];
      return p && p.credit ? p : null;
    },
  };
}
export type Catalog = ReturnType<typeof createCatalog>;
