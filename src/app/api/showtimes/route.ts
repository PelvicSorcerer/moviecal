import { NextResponse, type NextRequest } from 'next/server';

import { apiError } from '../../../lib/api/response';
import { authenticateApiRequest } from '../../../lib/auth/session';
import { lookUpShowtimes, readShowtimesRequest } from '../../../lib/showtimes/lookup';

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
  const query = readShowtimesRequest(request.nextUrl.searchParams);

  if ('error' in query) {
    return respond(apiError(query.error, query.status));
  }

  const result = await lookUpShowtimes(query);

  return respond('error' in result
    ? apiError(result.error, result.status, result.code)
    : NextResponse.json(result));
}
