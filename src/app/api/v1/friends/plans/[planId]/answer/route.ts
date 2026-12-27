import { NextResponse } from 'next/server';

import { readBodyFields, withFriendsActor } from '../../../../../../../lib/api/friends';
import { answerPlan } from '../../../../../../../lib/friends/plans';

/** Replaces the caller's whole answer. Never looks up showtimes. */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ planId: string }> },
): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { notThisTime, timeIds } = await readBodyFields(request);

    return NextResponse.json({
      plan: await answerPlan({ ...actor, ...await params, notThisTime, timeIds }),
    });
  });
}
