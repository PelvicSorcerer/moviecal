import { NextResponse } from 'next/server';

import { withFriendsActor } from '../../../../../../../../lib/api/friends';
import { removeMember } from '../../../../../../../../lib/friends';
import { toShareableOrigin } from '../../../../../../../../lib/request-origin';

/**
 * Removes someone from this circle, for the person in charge of it, and replaces its
 * invite link. `invite` is the new link, or `null` when there was no live one.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ circleId: string; memberId: string }> },
): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { circleId, memberId } = await params;
    const baseUrl = toShareableOrigin(new URL(request.url).origin);

    return NextResponse.json({
      invite: await removeMember({ ...actor, baseUrl, circleId, memberId }),
    });
  });
}
