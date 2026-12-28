import { NextResponse } from 'next/server';

import { withFriendsActor } from '../../../../../../../lib/api/friends';
import { createInvite, revokeInvite } from '../../../../../../../lib/friends';
import { toShareableOrigin } from '../../../../../../../lib/request-origin';

type Context = { params: Promise<{ circleId: string }> };

/**
 * Makes this circle's one invite link, replacing any earlier one, for the person in
 * charge of it. The raw link is in this answer only, and is never logged.
 */
export async function POST(request: Request, { params }: Context): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { circleId } = await params;
    const baseUrl = toShareableOrigin(new URL(request.url).origin);

    return NextResponse.json(await createInvite({ ...actor, baseUrl, circleId }), { status: 201 });
  });
}

/** Revokes the link without a new one. Safe to repeat. */
export async function DELETE(request: Request, { params }: Context): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { circleId } = await params;
    await revokeInvite({ ...actor, circleId });

    return new NextResponse(null, { status: 204 });
  });
}
