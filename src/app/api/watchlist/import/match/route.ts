import { NextResponse, type NextRequest } from 'next/server';

import { apiError, handleDomainError } from '../../../../../lib/api/response';
import { authenticateApiRequest } from '../../../../../lib/auth/session';
import {
  hasE2EAuthenticatedSession,
  searchE2EMovieCatalog,
} from '../../../../../lib/e2e/fixtures';
import { TMDbEnvironmentError, TMDbRequestError } from '../../../../../lib/tmdb/client';
import { matchImportQuery, MAX_IMPORT_TITLE_LENGTH } from '../../../../../lib/watchlist/import';
import { findMatch } from '../../../../../lib/watchlist/import-match';

/** Suggestions for one line of a pasted list: `?title=Heat&year=1995`. */
export async function GET(request: NextRequest) {
  const auth = await authenticateApiRequest(request);

  if (auth instanceof NextResponse) {
    return auth;
  }

  const respond = (response: NextResponse) => {
    auth.applyAuthCookies(response);
    return response;
  };
  const title = request.nextUrl.searchParams.get('title')?.trim() ?? '';
  const rawYear = request.nextUrl.searchParams.get('year');

  if (!title || title.length > MAX_IMPORT_TITLE_LENGTH) {
    return respond(apiError(`A title of up to ${MAX_IMPORT_TITLE_LENGTH} characters is required.`, 400));
  }

  if (rawYear !== null && !/^\d{4}$/.test(rawYear)) {
    return respond(apiError('Year must be four digits.', 400));
  }

  const year = rawYear === null ? null : Number(rawYear);

  try {
    if (hasE2EAuthenticatedSession(request.cookies)) {
      return NextResponse.json(matchImportQuery({ title, year }, searchE2EMovieCatalog(title)));
    }

    return respond(NextResponse.json(await findMatch(title, year)));
  } catch (error) {
    if (error instanceof TMDbEnvironmentError) {
      return respond(apiError('Movie search is unavailable until TMDb is configured.', 503));
    }

    if (error instanceof TMDbRequestError) {
      return respond(apiError(error.message, error.status, error.code));
    }

    return respond(handleDomainError(error));
  }
}
