import { NextResponse } from 'next/server';

import { readBodyFields, withFriendsActor } from '../../../../../../../lib/api/friends';
import { pickPlanTime } from '../../../../../../../lib/friends/plans';

/** Picks the time, or changes it, for the person who runs the plan. */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ planId: string }> },
): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { timeId } = await readBodyFields(request);

    return NextResponse.json({
      plan: await pickPlanTime({ ...actor, ...await params, timeId }),
    });
  });
}
