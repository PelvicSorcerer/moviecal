import { isE2ETestModeEnabled } from '../e2e/fixtures';
import { findE2EShowtimes } from '../e2e/showtimes';
import { readImdbId } from '../imdb';
import { getMovieDetails, TMDbRequestError } from '../tmdb/client';
import { createServerSupabaseServiceRoleClient } from '../supabase/server';
import { readTheaterCheck } from '../supabase/theater-checks';
import { isCalendarDate, isZipCode, type ShowtimesResponse } from './shared';
import { areShowtimesConfigured, findShowtimes } from './sources';
import { isTitlePlaying } from './theater-status';

/** What the website's route and the app's route both do. Neither logs the ZIP code. */

export interface ShowtimesRequest {
  tmdbId: number;
  /** YYYY-MM-DD */
  date: string;
  zip: string;
}

export interface ShowtimesFailure {
  code?: string;
  error: string;
  status: number;
}

/** Checks `?tmdb_id=&zip=&date=`. */
export function readShowtimesRequest(params: URLSearchParams): ShowtimesRequest | ShowtimesFailure {
  const rawTmdbId = params.get('tmdb_id') ?? '';
  const tmdbId = Number(rawTmdbId);
  const zip = params.get('zip') ?? '';
  const date = params.get('date') ?? '';

  if (!/^\d+$/.test(rawTmdbId) || !Number.isSafeInteger(tmdbId) || tmdbId <= 0) {
    return { error: 'A valid movie id is required.', status: 400 };
  }

  if (!isZipCode(zip)) {
    return { error: 'A five-digit ZIP code is required.', status: 400 };
  }

  if (!isCalendarDate(date)) {
    return { error: 'A valid date is required.', status: 400 };
  }

  return { tmdbId, zip, date };
}

/** By the stored check, so it costs no lookup. A search still works when it can't be read. */
async function readTitleLacksId(title: string): Promise<boolean> {
  try {
    return isTitlePlaying({ title }, await readTheaterCheck(createServerSupabaseServiceRoleClient()));
  } catch {
    console.error('[showtimes] Could not read which titles have no TMDb id.');

    return false;
  }
}

export async function lookUpShowtimes(
  { date, tmdbId, zip }: ShowtimesRequest,
): Promise<ShowtimesResponse | ShowtimesFailure> {
  if (isE2ETestModeEnabled()) {
    return findE2EShowtimes({ date, zip });
  }

  if (!areShowtimesConfigured()) {
    return { error: 'Showtimes are not set up.', status: 503 };
  }

  try {
    const detail = await getMovieDetails(tmdbId);
    const { imdb_id: imdbId, runtime } = detail.rawJson as { imdb_id?: unknown; runtime?: unknown };

    return await findShowtimes({
      movie: {
        imdbId: readImdbId(imdbId),
        releaseDate: detail.releaseDate,
        runtime: typeof runtime === 'number' && runtime > 0 ? runtime : undefined,
        title: detail.title,
        tmdbId,
      },
      date,
      titleLacksId: await readTitleLacksId(detail.title),
      zip,
    });
  } catch (error) {
    return error instanceof TMDbRequestError
      ? { code: error.code, error: error.message, status: error.status }
      : { error: 'Showtimes are unavailable right now.', status: 503 };
  }
}
