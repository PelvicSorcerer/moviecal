import zipCoordinates from 'us-zips/object';

import type { AreaTheater, RegionTheater } from '../supabase/database';
import { SHOWTIMES_RADIUS_MILES } from './shared';
import { milesBetween, type Coordinates } from './zip-codes';

/** Which areas matter to a home ZIP code. */

/** A stored check of an area, the first three digits of a ZIP code. */
export interface AreaCheck {
  area: string;
  /** ISO 8601 */
  checkedAt: string;
  /** The one day whose showings were read, YYYY-MM-DD. */
  showingsOn: string;
  /** Null when the area takes too many lookups, so nothing is known. */
  theaters: AreaTheater[] | null;
}

/** The stored theaters of a region, the first two digits of a ZIP code. */
export interface RegionList {
  /** ISO 8601 */
  readAt: string;
  region: string;
  theaters: RegionTheater[];
}

/** A theater can be nearer than the middle of its own ZIP code. */
const ZIP_MARGIN_MILES = 10;

const isNear = (home: Coordinates, place: Coordinates) =>
  milesBetween(home, place) <= SHOWTIMES_RADIUS_MILES;

/** The regions that can have a theater near a home ZIP code. */
export function findRegionsNear(home: Coordinates): string[] {
  const regions = new Set<string>();

  for (const [zip, place] of Object.entries(zipCoordinates as Record<string, Coordinates>)) {
    const region = zip.slice(0, 2);

    if (!regions.has(region)
      && milesBetween(home, place) <= SHOWTIMES_RADIUS_MILES + ZIP_MARGIN_MILES) {
      regions.add(region);
    }
  }

  return [...regions].sort();
}

/**
 * The areas that have a theater near a home ZIP code. Null when that isn't known: a
 * region wasn't read, or the source has no theaters for it at all.
 */
export function findAreasNear(home: Coordinates, regions: readonly RegionList[]): string[] | null {
  const lists = findRegionsNear(home).map((region) => regions.find((list) => list.region === region));

  if (!lists.every((list) => list !== undefined && list.theaters.length > 0)) return null;

  return [...new Set(lists.flatMap((list) => list!.theaters)
    .filter((theater) => isNear(home, theater))
    .map(({ zip }) => zip.slice(0, 3)))].sort();
}
