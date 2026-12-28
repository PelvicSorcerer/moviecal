import { NextResponse } from 'next/server';

import { readBodyFields, withFriendsActor } from '../../../../../../../lib/api/friends';
import { leaveCircle, renameOwnMember } from '../../../../../../../lib/friends';

type Context = { params: Promise<{ circleId: string }> };

/** Changes the caller's name in this circle, and in no other. */
export async function PATCH(request: Request, { params }: Context): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { circleId } = await params;
    const { name } = await readBodyFields(request);

    return NextResponse.json({ circle: await renameOwnMember({ ...actor, circleId, name }) });
  });
}

/** Leaves this circle. Does nothing for one the caller isn't in, so it is safe to repeat. */
export async function DELETE(request: Request, { params }: Context): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { circleId } = await params;
    await leaveCircle({ ...actor, circleId });

    return new NextResponse(null, { status: 204 });
  });
}
