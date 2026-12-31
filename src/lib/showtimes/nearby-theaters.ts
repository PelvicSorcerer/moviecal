import zipCoordinates from 'us-zips/object';

import type { AreaTheater, RegionTheater } from '../supabase/database';
import type { NearbyTheaters } from './near-home';
import { SHOWTIMES_RADIUS_MILES } from './shared';
import { isFreshCheck } from './theater-status';
import { milesBetween, type Coordinates } from './zip-codes';

/** Which areas matter to a home ZIP code, and what plays near it by their stored checks. */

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

export const isNear = (home: Coordinates, place: Coordinates) =>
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

  return lists.every((list) => list !== undefined && list.theaters.length > 0)
    ? listAreasNear(home, regions) : null;
}

/** The same by these regions alone, so areas of a region that isn't among them are missing. */
export function listAreasNear(home: Coordinates, regions: readonly RegionList[]): string[] {
  return [...new Set(regions.flatMap(({ theaters }) => theaters)
    .filter((theater) => isNear(home, theater))
    .map(({ zip }) => zip.slice(0, 3)))].sort();
}

const countTheatersNear = (home: Coordinates, regions: readonly RegionList[]) =>
  findRegionsNear(home).flatMap((region) => regions.find((list) => list.region === region)?.theaters ?? [])
    .filter((theater) => isNear(home, theater)).length;

/**
 * A stored check only has theaters with showings on its day. When most of those nearby are
 * missing, a chain's program is probably late, so the check can't say what doesn't play.
 * One missing theater is no reason: it can be closed for the season, or for good.
 */
export function findNearbyTheaters(
  home: Coordinates,
  { areas: checks, regions }: { areas: readonly AreaCheck[]; regions: readonly RegionList[] },
  now = new Date(),
): NearbyTheaters {
  const usable = checks.filter(({ checkedAt, theaters }) => theaters !== null && isFreshCheck(checkedAt, now));
  const playing = new Map<number, string>();
  let withShowings = 0;
  const unmatchedTitles = new Set<string>();

  for (const { checkedAt, theaters } of usable) {
    const checkedOn = checkedAt.slice(0, 10);

    for (const theater of theaters!.filter((place) => isNear(home, place))) {
      withShowings += 1;
      for (const tmdbId of theater.tmdb_ids) {
        if (checkedOn > (playing.get(tmdbId) ?? '')) playing.set(tmdbId, checkedOn);
      }
      for (const title of theater.unmatched_titles) unmatchedTitles.add(title);
    }
  }

  const areas = findAreasNear(home, regions);
  const needed = areas?.map((area) => usable.find((check) => check.area === area));
  const oldest = (days: string[]) => days.reduce((first, day) => (day < first ? day : first));
  let complete: NearbyTheaters['complete'] = null;

  if (needed?.length === 0) {
    // No theater is nearby, which only the lists of theaters say.
    const day = oldest(findRegionsNear(home)
      .map((region) => regions.find((list) => list.region === region)!.readAt.slice(0, 10)));
    complete = { checkedOn: day, showingsOn: day };
  } else if (needed?.every((check) => check !== undefined) && withShowings * 2 >= countTheatersNear(home, regions)) {
    complete = {
      checkedOn: oldest(needed.map((check) => check!.checkedAt.slice(0, 10))),
      showingsOn: oldest(needed.map((check) => check!.showingsOn)),
    };
  }

  return { complete, playing, unmatchedTitles };
}
