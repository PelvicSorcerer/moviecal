import { NextResponse } from 'next/server';

import { withFriendsActor } from '../../../../../../lib/api/friends';
import { getPlan } from '../../../../../../lib/friends/plans';

/** One plan, also when it is over. Never looks up showtimes. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ planId: string }> },
): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) =>
    NextResponse.json({ plan: await getPlan({ ...actor, ...await params }) }));
}
