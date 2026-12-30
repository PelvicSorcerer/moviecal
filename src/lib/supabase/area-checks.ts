import type { AreaCheck, RegionList } from '../showtimes/nearby-theaters';
import type { ServerSupabaseClient } from './server';

/**
 * What plays in the areas around home ZIP codes. Never log a database error's text
 * here, or an area or ZIP code together with a person.
 */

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
