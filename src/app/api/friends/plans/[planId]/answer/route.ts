import { NextResponse, type NextRequest } from 'next/server';

import { readBodyFields } from '../../../../../../lib/api/friends';
import { withFriendsWebActor } from '../../../../../../lib/api/friends-web';
import { answerPlan } from '../../../../../../lib/friends/plans';

/** Replaces the visitor's whole answer. Never looks up showtimes. */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ planId: string }> },
): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => {
    const { notThisTime, timeIds } = await readBodyFields(request);

    return NextResponse.json({ plan: await answerPlan({ ...actor, ...await params, notThisTime, timeIds }) });
  });
}
