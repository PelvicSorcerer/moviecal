import { NextResponse, type NextRequest } from 'next/server';

import { withFriendsWebActor } from '../../../../../../lib/api/friends-web';
import { listCountableLists } from '../../../../../../lib/friends';

/** The visitor's shared lists, each with whether it counts in this circle. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ circleId: string }> },
): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) =>
    NextResponse.json({ lists: await listCountableLists({ ...actor, ...await params }) }));
}
