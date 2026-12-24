import { NextResponse, type NextRequest } from 'next/server';

import { apiError, handleDomainError } from '../../../lib/api/response';
import { authenticateApiRequest } from '../../../lib/auth/session';
import { hasE2EAuthenticatedSession } from '../../../lib/e2e/fixtures';
import { findE2EShowtimes } from '../../../lib/e2e/showtimes';
import { readImdbId } from '../../../lib/imdb';
import { isCalendarDate, isZipCode } from '../../../lib/showtimes/shared';
import { areShowtimesConfigured, findShowtimes } from '../../../lib/showtimes/sources';
import {
  getMovieDetails,
  TMDbEnvironmentError,
  TMDbRequestError,
} from '../../../lib/tmdb/client';

/** One movie, near one ZIP code, on one day: `?tmdb_id=27205&zip=66062&date=2026-12-26`. */
export async function GET(request: NextRequest) {
  const auth = await authenticateApiRequest(request);

  if (auth instanceof NextResponse) {
    return auth;
  }

  const respond = (response: NextResponse) => {
    auth.applyAuthCookies(response);
    return response;
  };
  const params = request.nextUrl.searchParams;
  const rawTmdbId = params.get('tmdb_id') ?? '';
  const tmdbId = Number(rawTmdbId);
  const zip = params.get('zip') ?? '';
  const date = params.get('date') ?? '';

  if (!/^\d+$/.test(rawTmdbId) || !Number.isSafeInteger(tmdbId) || tmdbId <= 0) {
    return respond(apiError('A valid movie id is required.', 400));
  }

  if (!isZipCode(zip)) {
    return respond(apiError('A five-digit ZIP code is required.', 400));
  }

  if (!isCalendarDate(date)) {
    return respond(apiError('A valid date is required.', 400));
  }

  if (hasE2EAuthenticatedSession(request.cookies)) {
    return respond(NextResponse.json(findE2EShowtimes({ date, zip })));
  }

  if (!areShowtimesConfigured()) {
    return respond(apiError('Showtimes are not set up.', 503));
  }

  try {
    const detail = await getMovieDetails(tmdbId);

    return respond(NextResponse.json(await findShowtimes({
      movie: {
        imdbId: readImdbId((detail.rawJson as { imdb_id?: unknown }).imdb_id),
        releaseDate: detail.releaseDate,
        title: detail.title,
      },
      date,
      zip,
    })));
  } catch (error) {
    if (error instanceof TMDbEnvironmentError) {
      return respond(apiError('Showtimes are unavailable right now.', 503));
    }

    if (error instanceof TMDbRequestError) {
      return respond(apiError(error.message, error.status));
    }

    return respond(handleDomainError(error));
  }
}
