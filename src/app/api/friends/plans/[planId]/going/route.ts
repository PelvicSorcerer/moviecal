import { NextResponse, type NextRequest } from 'next/server';

import { readBodyFields } from '../../../../../../lib/api/friends';
import { withFriendsWebActor } from '../../../../../../lib/api/friends-web';
import { setPlanGoing } from '../../../../../../lib/friends/plans';

/** Drops the visitor out of the picked time, or joins them to it. */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ planId: string }> },
): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => {
    const { going, timeId } = await readBodyFields(request);

    return NextResponse.json({ plan: await setPlanGoing({ ...actor, ...await params, going, timeId }) });
  });
}
