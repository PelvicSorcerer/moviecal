import { NextResponse, type NextRequest } from 'next/server';

import { findApiCinemaShowtimes } from '../../../../lib/showtimes/api-cinema';

/**
 * TEMPORARY, for MOV-546's gate check. Preview deployments only; removed before
 * the pull request is ready. Answers fixed questions about theater coverage.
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

  if (/^(malco|amc)-[a-z0-9-]+$/.test(cinema) && isDate) {
    path = `/v1/cinemas/${cinema}/showtimes?date=${date}&include=movie&limit=50`;
  } else if (/^\d{2,3}$/.test(area) && /^\d+$/.test(tmdbId) && isDate) {
    path = `/v1/showtimes?country=US&zip_code=${area}&tmdb_id=${tmdbId}&date=${date}&limit=50`;
  } else if (/^\d{2,3}$/.test(area)) {
    path = `/v1/cinemas?country=US&zip_code=${area}&limit=50`;
  }

  const zip = params.get('zip') ?? '';

  if (/^\d{5}$/.test(zip) && /^\d+$/.test(tmdbId) && isDate) {
    const started = Date.now();
    const result = await findApiCinemaShowtimes({
      date, zip, movie: { releaseDate: null, title: '', tmdbId: Number(tmdbId) },
    }).catch((error: Error) => ({ error: `${error.name}: ${error.message}` }));
    return NextResponse.json({ ms: Date.now() - started, amcKey: Boolean(process.env.AMC_API_KEY), result });
  }

  const link = params.get('link') ?? '';

  if (/^[cs]\/[a-z0-9_.]+$/.test(link)) {
    const redirect = await fetch(`https://go.api-cinema.com/${link}`, { redirect: 'manual' });
    return NextResponse.json({ status: redirect.status, location: redirect.headers.get('location') });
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
