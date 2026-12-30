import type { NearbyTheaters } from '../showtimes/near-home';
import {
  findNearbyTheaters,
  findRegionsNear,
  type AreaCheck,
  type RegionList,
} from '../showtimes/nearby-theaters';
import type { TheaterCheck } from '../showtimes/theater-status';
import { findZipCoordinates } from '../showtimes/zip-codes';
import { readOwnHomeZip } from './home-zips';
import type { ServerSupabaseClient } from './server';
import { loadTheaterCheck } from './theater-checks';

/**
 * What plays in the areas around home ZIP codes. Never log a database error's text
 * here, or an area or ZIP code together with a person.
 */

/** What a movie's row gets from the stored checks. */
export interface TheaterFacts {
  nearby_theaters: NearbyTheaters | null;
  theater_check: TheaterCheck | null;
}

/** Each request makes its own clients, so this reads everything once per request. */
const nearby = new WeakMap<ServerSupabaseClient, Promise<NearbyTheaters | null>>();

/** The stored theaters of these regions, and the stored checks of the areas in them. */
export async function readStoredAreas(
  adminClient: ServerSupabaseClient,
  regions: readonly string[],
): Promise<{ areas: AreaCheck[]; regions: RegionList[] }> {
  if (regions.length === 0) return { areas: [], regions: [] };

  const [lists, checks] = await Promise.all([
    adminClient.from('region_theaters').select('region, read_at, theaters').in('region', regions),
    adminClient.from('area_checks').select('area, checked_at, showings_on, theaters')
      .or(regions.map((region) => `area.like.${region}*`).join(',')),
  ]);

  if (lists.error || checks.error) throw new Error('Could not read what plays in an area.');

  return {
    areas: checks.data.map((row) => ({
      area: row.area,
      checkedAt: new Date(row.checked_at).toISOString(),
      showingsOn: row.showings_on,
      theaters: row.theaters,
    })),
    regions: lists.data.map((row) => ({
      readAt: new Date(row.read_at).toISOString(), region: row.region, theaters: row.theaters,
    })),
  };
}

/** Replaces the stored check of the area. */
export async function saveAreaCheck(adminClient: ServerSupabaseClient, check: AreaCheck): Promise<void> {
  const { error } = await adminClient.from('area_checks').upsert({
    area: check.area,
    checked_at: check.checkedAt,
    showings_on: check.showingsOn,
    theaters: check.theaters,
  });

  if (error) throw new Error('Could not save what plays in an area.');
}

/** Replaces the stored theaters of the region. */
export async function saveRegionList(adminClient: ServerSupabaseClient, list: RegionList): Promise<void> {
  const { error } = await adminClient.from('region_theaters').upsert({
    read_at: list.readAt, region: list.region, theaters: list.theaters,
  });

  if (error) throw new Error('Could not save the theaters of a region.');
}

async function readNearbyTheaters(
  adminClient: ServerSupabaseClient,
  userClient: ServerSupabaseClient,
): Promise<NearbyTheaters | null> {
  const zip = await readOwnHomeZip(userClient);
  const home = zip === null ? null : findZipCoordinates(zip);

  return home && findNearbyTheaters(home, await readStoredAreas(adminClient, findRegionsNear(home)));
}

function loadNearbyTheaters(
  adminClient: ServerSupabaseClient,
  userClient: ServerSupabaseClient,
): Promise<NearbyTheaters | null> {
  // The calendar feed and the nightly refresh have no signed-in person, and use the
  // server's own client for both. That one can read everyone's home ZIP code.
  if (adminClient === userClient) return Promise.resolve(null);

  const loaded = nearby.get(userClient) ?? readNearbyTheaters(adminClient, userClient).catch(() => {
    console.error('[showtimes] Could not read what plays near a home ZIP code.');

    return null;
  });
  nearby.set(userClient, loaded);

  return loaded;
}

/**
 * Both checks for the person `userClient` is signed in as. Either is null when there is
 * none or it can't be read: a list still works without them.
 */
export async function loadTheaterFacts({ adminClient, userClient }: {
  adminClient: ServerSupabaseClient;
  userClient: ServerSupabaseClient;
}): Promise<TheaterFacts> {
  const [nearbyTheaters, theaterCheck] = await Promise.all([
    loadNearbyTheaters(adminClient, userClient),
    loadTheaterCheck(adminClient),
  ]);

  return { nearby_theaters: nearbyTheaters, theater_check: theaterCheck };
}
