import { NextResponse, type NextRequest } from 'next/server';

import { readBodyFields } from '../../../../../../lib/api/friends';
import { withFriendsWebActor } from '../../../../../../lib/api/friends-web';
import { leaveCircle, renameOwnMember } from '../../../../../../lib/friends';

type Context = { params: Promise<{ circleId: string }> };

/** Changes the visitor's name in this circle, and in no other. */
export async function PATCH(request: NextRequest, { params }: Context): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => {
    const { circleId } = await params;
    const { name } = await readBodyFields(request);

    return NextResponse.json({ circle: await renameOwnMember({ ...actor, circleId, name }) });
  });
}

/** Leaves this circle. Does nothing for one the visitor isn't in, so it is safe to repeat. */
export async function DELETE(request: NextRequest, { params }: Context): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => {
    const { circleId } = await params;
    await leaveCircle({ ...actor, circleId });

    return new NextResponse(null, { status: 204 });
  });
}
