import { NextResponse } from 'next/server';

import { apiError, handleDomainError } from '../../../../lib/api/response';
import { resolveBearerIdentity } from '../../../../lib/auth/bearer-identity';
import { lookUpShowtimes, readShowtimesRequest } from '../../../../lib/showtimes/lookup';
import {
  SHOWTIMES_CREDITS,
  SHOWTIMES_RADIUS_MILES,
  SHOWTIMES_SOURCE_NAMES,
} from '../../../../lib/showtimes/shared';

/**
 * The website's showtimes for the app: `?tmdb_id=27205&zip=66062&date=2026-12-26`.
 *
 * Auth: `Authorization: Bearer <access-token>` only; no cookies, no refresh. The
 * answer also carries each source's name, its credit and the radius, so the app
 * does not keep its own copies. Neither the ZIP code nor the token is logged.
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    if (!await resolveBearerIdentity(request)) {
      return apiError('Unauthorized.', 401);
    }

    const query = readShowtimesRequest(new URL(request.url).searchParams);

    if ('error' in query) {
      return apiError(query.error, query.status);
    }

    const result = await lookUpShowtimes(query);

    if ('error' in result) {
      return apiError(result.error, result.status, result.code);
    }

    return NextResponse.json({
      radiusMiles: SHOWTIMES_RADIUS_MILES,
      sources: result.sources.map((source) => ({
        ...source,
        name: SHOWTIMES_SOURCE_NAMES[source.source],
        credit: SHOWTIMES_CREDITS[source.source] ?? null,
      })),
    });
  } catch (error) {
    return handleDomainError(error);
  }
}
