import { NextResponse, type NextRequest } from 'next/server';

import { readBodyFields } from '../../../../../../lib/api/friends';
import { withFriendsWebActor } from '../../../../../../lib/api/friends-web';
import { pickPlanTime } from '../../../../../../lib/friends/plans';

/** Picks the time, or changes it, for the person who runs the plan. */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ planId: string }> },
): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => {
    const { timeId } = await readBodyFields(request);

    return NextResponse.json({ plan: await pickPlanTime({ ...actor, ...await params, timeId }) });
  });
}
