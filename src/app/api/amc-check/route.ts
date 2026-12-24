// Temporary: checks AMC's live answers from a Preview deployment. Never merge.
import { NextResponse, type NextRequest } from 'next/server';

import { readImdbId } from '../../../lib/imdb';
import { findAmcShowtimes, readAmcApiKey } from '../../../lib/showtimes/amc';
import { getMovieDetails } from '../../../lib/tmdb/client';

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const key = readAmcApiKey();

  if (process.env.VERCEL_ENV !== 'preview') return new NextResponse(null, { status: 404 });
  if (!key) return NextResponse.json({ hasKey: false });

  const params = request.nextUrl.searchParams;
  const path = params.get('path');
  let body: unknown;

  // The key's shape only, to spot a bad paste.
  if (params.has('shape')) {
    const raw = process.env.AMC_API_KEY ?? '';
    return NextResponse.json({
      length: raw.length,
      trimmedLength: key.length,
      isUuid: /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key),
      hasSpaceInside: /\s/.test(key),
      hasQuotesOrLabel: /["':=]/.test(key),
      hasNonAscii: /[^\x20-\x7e]/.test(key),
      looksLikePlaceholder: /placeholder|replace|your|paste|todo|change|key/i.test(key),
    });
  }

  try {
    if (path) {
      if (!/^\/v2\/[\w/-]+(\?[\w=&.-]*)?$/.test(path)) return NextResponse.json({ error: 'path' }, { status: 400 });

      const response = await fetch(`https://api.amctheatres.com${path}`, {
        headers: { accept: 'application/json', 'X-AMC-Vendor-Key': key },
        cache: 'no-store',
        signal: AbortSignal.timeout(20_000),
      });
      const text = await response.text();
      const pick = params.get('pick')?.split(',');
      let data: unknown = text.slice(0, 1500);

      try {
        data = JSON.parse(text);
        const list = Object.values((data as { _embedded?: object })._embedded ?? {}).find(Array.isArray);
        if (pick && list) {
          data = {
            count: (data as { count?: number }).count,
            items: list.map((item) => pick.map((name) => item[name] ?? null)),
          };
        }
      } catch { /* not JSON */ }

      body = { status: response.status, data };
    } else {
      const detail = await getMovieDetails(Number(params.get('tmdb')));
      const movie = {
        imdbId: readImdbId((detail.rawJson as { imdb_id?: unknown }).imdb_id),
        releaseDate: detail.releaseDate,
        title: detail.title,
        tmdbId: Number(params.get('tmdb')),
      };
      const started = Date.now();
      const result = await findAmcShowtimes({ movie, date: params.get('date') ?? '', zip: params.get('zip') ?? '' });
      body = { movie, ms: Date.now() - started, result };
    }
  } catch (error) {
    body = { error: error instanceof Error ? `${error.name}: ${error.message}` : 'unknown' };
  }

  return new NextResponse(JSON.stringify(body).split(key).join('[KEY]'), {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}
