import { NextResponse, type NextRequest } from 'next/server';

import { readBodyFields } from '../../../../../../../lib/api/friends';
import { withFriendsWebActor } from '../../../../../../../lib/api/friends-web';
import { setListCounts } from '../../../../../../../lib/friends';

/** Turns one shared list on or off for the visitor in this circle, and in no other. */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ circleId: string; watchlistId: string }> },
): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => {
    const { counts } = await readBodyFields(request);
    await setListCounts({ ...actor, ...await params, counts });

    return new NextResponse(null, { status: 204 });
  });
}
