import { NextResponse } from 'next/server';

import { findApiCinemaShowtimes } from '../../../lib/showtimes/api-cinema';

export const dynamic = 'force-dynamic';

/** TEMPORARY, never merge (MOV-794): one fixed search through the real code, kept 12 hours. */
export async function GET() {
  if (process.env.VERCEL_ENV !== 'preview') return new NextResponse(null, { status: 404 });

  const result = await findApiCinemaShowtimes({
    date: '2027-01-02', movie: { releaseDate: '2026-12-24', title: 'Werwulf', tmdbId: 1421903 }, zip: '72712',
  });

  return NextResponse.json({
    status: result.status,
    theaters: result.theaters.map(({ name, showings }) => ({
      name, showings: showings.map(({ auditorium, startsAt }) => [startsAt, auditorium]),
    })),
  });
}
