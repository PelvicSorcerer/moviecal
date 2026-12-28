import { NextResponse } from 'next/server';

import { readBodyFields, withFriendsActor } from '../../../../../../../../lib/api/friends';
import { setListCounts } from '../../../../../../../../lib/friends';

/** Turns one shared list on or off for the caller in this circle, and in no other. */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ circleId: string; watchlistId: string }> },
): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { counts } = await readBodyFields(request);
    await setListCounts({ ...actor, ...await params, counts });

    return new NextResponse(null, { status: 204 });
  });
}
