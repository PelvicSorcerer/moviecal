import { NextResponse } from 'next/server';

import { withFriendsActor } from '../../../../../../../lib/api/friends';
import { listCountableLists } from '../../../../../../../lib/friends';

/** The caller's shared lists, each with whether it counts in this circle. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ circleId: string }> },
): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) =>
    NextResponse.json({ lists: await listCountableLists({ ...actor, ...await params }) }));
}
