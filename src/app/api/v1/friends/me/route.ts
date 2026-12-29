import { NextResponse } from 'next/server';

import { readBodyFields, withFriendsActor } from '../../../../../lib/api/friends';
import { leaveCircle, renameOwnMember } from '../../../../../lib/friends';

/** Changes the name the caller's friends see. */
export async function PATCH(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { name } = await readBodyFields(request);

    return NextResponse.json({ circle: await renameOwnMember({ ...actor, circleId: null, name }) });
  });
}

/** Leaves the circle. Does nothing for someone in none, so it is safe to repeat. */
export async function DELETE(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    await leaveCircle({ ...actor, circleId: null });

    return new NextResponse(null, { status: 204 });
  });
}
