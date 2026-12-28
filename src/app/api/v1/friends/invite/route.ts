import { NextResponse } from 'next/server';

import { withFriendsActor } from '../../../../../lib/api/friends';
import { createInvite, revokeInvite } from '../../../../../lib/friends';
import { toShareableOrigin } from '../../../../../lib/request-origin';

/**
 * Makes the circle's one invite link, replacing any earlier one, for the person
 * in charge. The raw link is in this answer only, and is never logged.
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => NextResponse.json(
    await createInvite({
      ...actor, baseUrl: toShareableOrigin(new URL(request.url).origin), circleId: null,
    }),
    { status: 201 },
  ));
}

/** Revokes the link without a new one. Safe to repeat. */
export async function DELETE(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    await revokeInvite({ ...actor, circleId: null });

    return new NextResponse(null, { status: 204 });
  });
}
