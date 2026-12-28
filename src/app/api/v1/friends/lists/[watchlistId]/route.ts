import { NextResponse } from 'next/server';

import { readBodyFields, withFriendsActor } from '../../../../../../lib/api/friends';
import { setListCounts } from '../../../../../../lib/friends';

/** Turns one shared list on or off for the caller. Safe to repeat. */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ watchlistId: string }> },
): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { counts } = await readBodyFields(request);
    await setListCounts({ ...actor, ...await params, circleId: null, counts });

    return new NextResponse(null, { status: 204 });
  });
}
