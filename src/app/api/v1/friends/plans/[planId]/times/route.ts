import { NextResponse } from 'next/server';

import { readBodyFields, withFriendsActor } from '../../../../../../../lib/api/friends';
import { addPlanTimes } from '../../../../../../../lib/friends/plans';

/** Offers more times, for anyone in the plan. Safe to repeat. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ planId: string }> },
): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { timeZone, times } = await readBodyFields(request);

    return NextResponse.json({
      plan: await addPlanTimes({ ...actor, ...await params, timeZone, times }),
    });
  });
}
