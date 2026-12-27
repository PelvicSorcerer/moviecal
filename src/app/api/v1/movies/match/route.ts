import { NextResponse } from 'next/server';

import { apiError, handleDomainError } from '../../../../../lib/api/response';
import { extractBearerToken } from '../../../../../lib/auth/bearer';
import { resolveAuthTokensWithClient } from '../../../../../lib/auth/identity';
import {
  isE2ETestModeEnabled,
  searchE2EMovieCatalog,
} from '../../../../../lib/e2e/fixtures';
import { createServerSupabaseClient } from '../../../../../lib/supabase/server';
import { TMDbEnvironmentError, TMDbRequestError } from '../../../../../lib/tmdb/client';
import {
  matchImportQuery,
  MAX_IMPORT_TITLE_LENGTH,
  parseImportLine,
  type ImportMatch,
} from '../../../../../lib/watchlist/import';
import { findMatch } from '../../../../../lib/watchlist/import-match';

/** Longer than a title, to leave room for numbering, a year and a rating. */
const MAX_LINE_LENGTH = 500;

/**
 * Suggestions for one line of a pasted movie list, for native/mobile clients:
 * `?line=1. Heat (1995) ★★★★`.
 *
 * Auth is `Authorization: Bearer <access-token>` only, as for
 * `/api/v1/movies/search`: no cookies and no silent refresh. The line is read
 * here so that the rules for it stay in one place, then matched exactly as the
 * website's `/api/watchlist/import/match` does. Nothing is written.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const token = extractBearerToken(request);

  if (!token) {
    return apiError('Unauthorized.', 401);
  }

  const auth = await resolveAuthTokensWithClient(
    createServerSupabaseClient(token),
    { accessToken: token, refreshToken: '' },
    { allowRefresh: false },
  );

  if (!auth.user) {
    return apiError('Unauthorized.', 401);
  }

  const line = new URL(request.url).searchParams.get('line')?.trim() ?? '';

  if (!line || line.length > MAX_LINE_LENGTH) {
    return apiError(`A line of up to ${MAX_LINE_LENGTH} characters is required.`, 400);
  }

  const query = parseImportLine(line);

  if (!query) {
    const none: ImportMatch = { candidates: [], confidentId: null };

    return NextResponse.json({ query, ...none });
  }

  const title = query.title.slice(0, MAX_IMPORT_TITLE_LENGTH).trim();

  try {
    const match = isE2ETestModeEnabled()
      ? matchImportQuery({ title, year: query.year }, searchE2EMovieCatalog(title))
      : await findMatch(title, query.year);

    return NextResponse.json({ query, ...match });
  } catch (error) {
    if (error instanceof TMDbEnvironmentError) {
      return apiError('Movie search is unavailable until TMDb is configured.', 503);
    }

    if (error instanceof TMDbRequestError) {
      return apiError(error.message, error.status, error.code);
    }

    return handleDomainError(error);
  }
}
