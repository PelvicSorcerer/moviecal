import { NextResponse } from 'next/server';

import { findStillPlaying } from '../../../lib/showtimes/tonight';
import { createServerSupabaseServiceRoleClient } from '../../../lib/supabase/server';

/** TEMPORARY, for one measurement on a preview (MOV-777). Never merge it. */
export const maxDuration = 300;

export async function GET(request: Request): Promise<NextResponse> {
  if (process.env.VERCEL_ENV !== 'preview') return NextResponse.json({}, { status: 404 });

  const params = new URL(request.url).searchParams;
  const day = params.get('day') === 'tomorrow' ? 1 : 0;
  // The day in Bentonville.
  const date = new Date(Date.now() - 6 * 3_600_000 + day * 86_400_000).toISOString().slice(0, 10);
  const movies = (params.get('ids') ?? '').split(',').filter(Boolean)
    .map((id) => ({ tmdbId: Number(id), theaterStatus: 'playing' as const }));

  return NextResponse.json(await findStillPlaying(createServerSupabaseServiceRoleClient(), {
    date, movies, zip: '72712',
  }));
}
