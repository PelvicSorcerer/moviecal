import { NextResponse } from 'next/server';

import { withFriendsActor } from '../../../../../lib/api/friends';
import { listSharedMovies } from '../../../../../lib/friends';

/** The movies the caller and someone in their first circle both want to see, by the lists each counts. */
export async function GET(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) =>
    NextResponse.json({ movies: await listSharedMovies(actor) }));
}
