import { NextResponse } from 'next/server';

import { withFriendsActor } from '../../../../../lib/api/friends';
import { listMoviesByCircle } from '../../../../../lib/friends';

/** The movies in common with every circle of the caller's, each movie once. */
export async function GET(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) =>
    NextResponse.json({ movies: await listMoviesByCircle(actor) }));
}
