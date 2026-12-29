import { NextResponse, type NextRequest } from 'next/server';

import { withFriendsWebActor } from '../../../../../lib/api/friends-web';
import { removeMember } from '../../../../../lib/friends';
import { toShareableOrigin } from '../../../../../lib/request-origin';

/**
 * Removes someone, for the person in charge. `invite` is the link that replaced
 * the live one, or `null` when there was none.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ memberId: string }> },
): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => NextResponse.json({
    invite: await removeMember({
      ...actor,
      baseUrl: toShareableOrigin(request.nextUrl.origin),
      circleId: null,
      memberId: (await params).memberId,
    }),
  }));
}
