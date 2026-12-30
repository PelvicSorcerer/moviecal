import zipCoordinates from 'us-zips/object';

import { isZipCode, SHOWTIMES_RADIUS_MILES } from './shared';

/** ZIP codes and where they are, from a package, so that no other service sees either. */

export interface Coordinates {
  latitude: number;
  longitude: number;
}

const EARTH_RADIUS_MILES = 3_959;
const COORDINATES = zipCoordinates as Record<string, Coordinates | undefined>;

/** The middle of a ZIP code's area. Null for one that isn't known. */
export function findZipCoordinates(zip: string): Coordinates | null {
  return isZipCode(zip) ? COORDINATES[zip] ?? null : null;
}

export function milesBetween(from: Coordinates, to: Coordinates): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitude = radians(to.latitude - from.latitude);
  const longitude = radians(to.longitude - from.longitude);
  const a = Math.sin(latitude / 2) ** 2
    + Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) * Math.sin(longitude / 2) ** 2;

  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.sqrt(a));
}

/**
 * The ZIP code whose middle is closest, or null with none as near as a theater has
 * to be. Just across the border that is still a US one, and in the emptiest parts
 * of the US there can be none, so null doesn't prove that a place is abroad.
 */
export function findNearestZip(place: Coordinates): string | null {
  let nearest: string | null = null;
  let nearestMiles = SHOWTIMES_RADIUS_MILES;

  for (const [zip, coordinates] of Object.entries(COORDINATES)) {
    const miles = milesBetween(place, coordinates!);

    if (miles <= nearestMiles) {
      nearest = zip;
      nearestMiles = miles;
    }
  }

  return nearest;
}
