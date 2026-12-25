import { NextResponse, type NextRequest } from 'next/server';

/**
 * TEMPORARY, to look into missing showtimes near 72712. Preview deployments only;
 * never merge it. Answers fixed questions about theater coverage.
 */
export async function GET(request: NextRequest) {
  const key = process.env.API_CINEMA_KEY?.trim();

  if (process.env.VERCEL_ENV !== 'preview') return new NextResponse(null, { status: 404 });
  if (!key) return NextResponse.json({ keyPresent: false });

  const params = request.nextUrl.searchParams;
  const cinema = params.get('cinema') ?? '';
  const area = params.get('area') ?? '';
  const date = params.get('date') ?? '';
  const tmdbId = params.get('tmdb') ?? '';
  const isDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
  let path = '/v1/cinemas?country=US&q=malco&limit=200';

  if (/^[a-z0-9-]+$/.test(cinema) && isDate) {
    path = `/v1/cinemas/${cinema}/showtimes?date=${date}&include=movie&limit=50`;
  } else if (/^\d{2,3}$/.test(area) && /^\d+$/.test(tmdbId) && isDate) {
    path = `/v1/showtimes?country=US&zip_code=${area}&tmdb_id=${tmdbId}&date=${date}&limit=50`;
  } else if (!area && /^\d+$/.test(tmdbId) && isDate) {
    path = `/v1/showtimes?country=US&tmdb_id=${tmdbId}&date=${date}&limit=50`;
  } else if (/^\d{2,3}$/.test(area)) {
    path = `/v1/cinemas?country=US&zip_code=${area}&limit=50`;
  }

  const response = await fetch(`https://api.api-cinema.com${path}`, {
    headers: { authorization: `Bearer ${key}` },
    next: { revalidate: 3600 },
    signal: AbortSignal.timeout(15_000),
  });

  return NextResponse.json({
    status: response.status,
    quotaRemaining: response.headers.get('x-weekly-quota-remaining'),
    body: await response.json().catch(() => null),
  });
}
