import { NextResponse } from 'next/server';

/** TEMPORARY, never merge: does API Cinéma give the auditorium of US showings? One lookup, kept a day. */
export async function GET() {
  if (process.env.VERCEL_ENV !== 'preview') return new NextResponse(null, { status: 404 });

  const params = new URLSearchParams({ country: 'US', zip_code: '727', date: '2027-01-01', limit: '50' });
  const response = await fetch(`https://api.api-cinema.com/v1/showtimes?${params}`, {
    headers: { accept: 'application/json', authorization: `Bearer ${process.env.API_CINEMA_KEY?.trim() ?? ''}` },
    next: { revalidate: 86_400 },
  });
  const body = await response.json();

  return NextResponse.json({
    status: response.status,
    left: response.headers.get('x-weekly-quota-remaining'),
    error: body.error?.code,
    total: body.meta?.total,
    showings: (body.data ?? []).map((row: Record<string, unknown>) => ({
      theater: (row.cinema as { name?: string } | undefined)?.name,
      screens: (row.cinema as { screens?: number } | undefined)?.screens,
      startsAt: row.startsAt, room: row.room, format: row.format, title: row.rawTitle,
      hasBooking: Boolean(row.bookingUrl),
      bookingHost: typeof row.bookingUrl === 'string' ? new URL(row.bookingUrl).host : null,
    })),
  });
}
