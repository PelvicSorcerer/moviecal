import { NextResponse } from 'next/server';

import { withFriendsActor } from '../../../../../lib/api/friends';
import { createInvite } from '../../../../../lib/friends';
import { toShareableOrigin } from '../../../../../lib/request-origin';

/**
 * Makes the circle's one invite link, replacing any earlier one, for the person
 * in charge. The raw link is in this answer only, and is never logged.
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async ({ repository }) => NextResponse.json(
    await createInvite({
      baseUrl: toShareableOrigin(new URL(request.url).origin), repository,
    }),
    { status: 201 },
  ));
}

/** Revokes the link without a new one. Safe to repeat. */
export async function DELETE(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async ({ repository }) => {
    await repository.rotateInviteLink(null);

    return new NextResponse(null, { status: 204 });
  });
}
