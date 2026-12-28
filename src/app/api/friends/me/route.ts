import { NextResponse, type NextRequest } from 'next/server';

import { readBodyFields } from '../../../../lib/api/friends';
import { withFriendsWebActor } from '../../../../lib/api/friends-web';
import { renameOwnMember } from '../../../../lib/friends';

/** Changes the name the visitor's friends see. */
export async function PATCH(request: NextRequest): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => {
    const { name } = await readBodyFields(request);

    return NextResponse.json({ circle: await renameOwnMember({ ...actor, name }) });
  });
}

/** Leaves the circle. Does nothing for someone in none, so it is safe to repeat. */
export async function DELETE(request: NextRequest): Promise<NextResponse> {
  return withFriendsWebActor(request, async ({ repository }) => {
    await repository.leaveCircle();

    return new NextResponse(null, { status: 204 });
  });
}
