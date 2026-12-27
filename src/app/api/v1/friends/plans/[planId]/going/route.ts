import { NextResponse } from 'next/server';

import { readBodyFields, withFriendsActor } from '../../../../../../../lib/api/friends';
import { setPlanGoing } from '../../../../../../../lib/friends/plans';

/** Drops the caller out of the picked time, or joins them to it. */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ planId: string }> },
): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { going, timeId } = await readBodyFields(request);

    return NextResponse.json({
      plan: await setPlanGoing({ ...actor, ...await params, going, timeId }),
    });
  });
}
