import { NextResponse } from 'next/server';

import { withFriendsActor } from '../../../../../lib/api/friends';
import { listCountableLists } from '../../../../../lib/friends';

/** The caller's shared lists, each with whether it counts as movies they want to see. */
export async function GET(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) =>
    NextResponse.json({ lists: await listCountableLists({ ...actor, circleId: null }) }));
}
