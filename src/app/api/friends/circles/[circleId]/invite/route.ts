import { NextResponse, type NextRequest } from 'next/server';

import { withFriendsWebActor } from '../../../../../../lib/api/friends-web';
import { createInvite } from '../../../../../../lib/friends';
import { toShareableOrigin } from '../../../../../../lib/request-origin';

/**
 * Makes this circle's one invite link, replacing any earlier one, for the person in
 * charge of it. The raw link is in this answer only, and is never logged.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ circleId: string }> },
): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => {
    const { circleId } = await params;
    const baseUrl = toShareableOrigin(request.nextUrl.origin);

    return NextResponse.json(await createInvite({ ...actor, baseUrl, circleId }), { status: 201 });
  });
}
