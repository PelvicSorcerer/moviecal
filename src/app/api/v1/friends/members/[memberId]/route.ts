import { NextResponse } from 'next/server';

import { withFriendsActor } from '../../../../../../lib/api/friends';
import { removeMember } from '../../../../../../lib/friends';
import { toShareableOrigin } from '../../../../../../lib/request-origin';

/**
 * Removes someone, for the person in charge, and replaces the invite link so that
 * they can't come back with it. `invite` is the new link, or `null` when there
 * was no live one.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ memberId: string }> },
): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => NextResponse.json({
    invite: await removeMember({
      ...actor,
      baseUrl: toShareableOrigin(new URL(request.url).origin),
      circleId: null,
      memberId: (await params).memberId,
    }),
  }));
}
