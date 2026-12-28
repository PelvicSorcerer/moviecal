import type { TheaterCheck } from '../showtimes/theater-status';
import type { ServerSupabaseClient } from './server';

/** Null when there has been no check. Throws when it can't be read. */
export async function readTheaterCheck(adminClient: ServerSupabaseClient): Promise<TheaterCheck | null> {
  const { data, error } = await adminClient
    .from('theater_checks')
    .select('checked_at, playing_tmdb_ids, unmatched_titles')
    .maybeSingle();

  if (error) throw new Error('Could not read which movies are playing.');

  return data && {
    checkedAt: new Date(data.checked_at).toISOString(),
    playingTmdbIds: new Set(data.playing_tmdb_ids),
    unmatchedTitles: new Set(data.unmatched_titles),
  };
}

/** Replaces the stored check. */
export async function saveTheaterCheck(
  adminClient: ServerSupabaseClient,
  check: TheaterCheck,
): Promise<void> {
  const { error } = await adminClient.from('theater_checks').upsert({
    id: true,
    checked_at: check.checkedAt,
    playing_tmdb_ids: [...check.playingTmdbIds],
    unmatched_titles: [...check.unmatchedTitles],
  });

  if (error) throw new Error('Could not save which movies are playing.');
}
