import { NextResponse, type NextRequest } from 'next/server';

import { readBodyFields } from '../../../../../../lib/api/friends';
import { withFriendsWebActor } from '../../../../../../lib/api/friends-web';
import { addPlanTimes } from '../../../../../../lib/friends/plans';

/** Offers more times, for anyone who can see the plan. Safe to repeat. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ planId: string }> },
): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => {
    const { timeZone, times } = await readBodyFields(request);

    return NextResponse.json({
      plan: await addPlanTimes({ ...actor, ...await params, timeZone, times }),
    });
  });
}
