import { NextResponse, type NextRequest } from 'next/server';

import { createAccessTokenCookieOptions } from '../auth/cookies';
import {
  tidyAuditorium, withoutSeatNote, withSeatNote, type SeatNote, type TheaterSeatNotes,
} from '../seat-notes';
import { E2E_COOKIE_MAX_AGE_SECONDS, E2E_SEAT_NOTES_COOKIE } from './fixtures';

/** Answers for the best seats in browser tests, which keep them in a cookie. */
export async function answerE2ESeatNotes(request: NextRequest, noteId?: string): Promise<NextResponse> {
  const saved = JSON.parse(request.cookies.get(E2E_SEAT_NOTES_COOKIE)?.value || '[]') as TheaterSeatNotes[];
  const keep = (response: NextResponse, theaters: TheaterSeatNotes[]) => {
    response.cookies.set(
      E2E_SEAT_NOTES_COOKIE, JSON.stringify(theaters), createAccessTokenCookieOptions(E2E_COOKIE_MAX_AGE_SECONDS),
    );
    return response;
  };

  if (request.method === 'GET') return NextResponse.json({ theaters: saved });
  if (request.method === 'DELETE') {
    return keep(new NextResponse(null, { status: 204 }), withoutSeatNote(saved, noteId!));
  }

  const body = await request.json() as Record<string, string>;
  const note: SeatNote = {
    id: noteId ?? crypto.randomUUID(),
    auditorium: tidyAuditorium(body.auditorium),
    bestRow: body.bestRow || null,
    layout: body.layout || null,
    rows: body.rows,
  };
  const theater = saved.find(({ notes }) => notes.some(({ id }) => id === noteId))
    ?? { id: body.theaterId, name: body.theaterName };

  return keep(NextResponse.json({ note }, { status: noteId ? 200 : 201 }), withSeatNote(saved, theater, note));
}
