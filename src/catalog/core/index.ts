// The catalogue engine's public face. Data files load through import.meta.glob, so a new file needs no code edit.
import { createCatalog, type DataModules } from './catalog';
import type { PlantName } from './schema';
import names from './names.json';

const modules: DataModules = import.meta.glob('../data/**/*.json', { eager: true });
const catalog = createCatalog(names as PlantName[], modules);

export const allPlants = catalog.allPlants;
export const getPlant = catalog.getPlant;
export const searchPlants = catalog.searchPlants;
export const registerExtra = catalog.registerExtra;
export const registerPhotos = catalog.registerPhotos;
export const photoFor = catalog.photoFor;
export const NAMES: readonly PlantName[] = names as PlantName[];

export { CITIES, searchCities, nearestCity, distanceKm, type CatalogCity } from './cities';
export { seasonFor } from './seasons';
export { AI_GUIDE_NOTE, AI_TOX_TEXT, cleanCare, guidePlant, isOwnPlant } from './aiGuide';
export { normalize, type SearchHit } from './search';
export { createCatalog, type Catalog } from './catalog';
export {
  validatePlant, isStub, namesChemical, TOPICS, GROUPS,
  type CatalogPlant, type PlantStub, type AnyPlant, type PlantName, type CatalogPhoto, type Topic,
  type PlantGroup, type PlantKind, type ToxicLevel, type PropagationMethod,
} from './schema';
