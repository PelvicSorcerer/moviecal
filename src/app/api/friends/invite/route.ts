import { NextResponse, type NextRequest } from 'next/server';

import { withFriendsWebActor } from '../../../../lib/api/friends-web';
import { createInvite } from '../../../../lib/friends';
import { toShareableOrigin } from '../../../../lib/request-origin';

/**
 * Makes the circle's one invite link, replacing any earlier one, for the person
 * in charge. The raw link is in this answer only, and is never logged.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => NextResponse.json(
    await createInvite({
      ...actor, baseUrl: toShareableOrigin(request.nextUrl.origin), circleId: null,
    }),
    { status: 201 },
  ));
}
