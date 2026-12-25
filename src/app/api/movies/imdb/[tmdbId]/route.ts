import { NextResponse } from 'next/server';

import { apiError } from '../../../../../lib/api/response';
import { imdbMovieUrl, imdbSearchUrl, readImdbId } from '../../../../../lib/imdb';
import { getMovieDetails } from '../../../../../lib/tmdb/client';

const TITLE_LIMIT = 200;

/**
 * Sends a movie's IMDb link on to IMDb. Every destination is built on
 * imdb.com; a movie without a known IMDb id lands on IMDb's title search.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ tmdbId: string }> },
) {
  const { tmdbId: rawTmdbId } = await params;
  const tmdbId = Number(rawTmdbId);

  if (!/^\d+$/.test(rawTmdbId) || !Number.isSafeInteger(tmdbId) || tmdbId <= 0) {
    return apiError('A valid movie id is required.', 400);
  }

  let title = (new URL(request.url).searchParams.get('title') ?? '').slice(0, TITLE_LIMIT);

  try {
    const detail = await getMovieDetails(tmdbId);
    const imdbId = readImdbId((detail.rawJson as { imdb_id?: unknown }).imdb_id);

    if (imdbId) {
      return NextResponse.redirect(imdbMovieUrl(imdbId), 307);
    }

    title = detail.title;
  } catch {
    // The person asked for IMDb, so send them to its search, not to an error page.
  }

  return NextResponse.redirect(imdbSearchUrl(title.replace(/\p{Surrogate}/gu, '')), 307);
}
