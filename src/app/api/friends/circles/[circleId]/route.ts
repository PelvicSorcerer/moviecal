import { NextResponse, type NextRequest } from 'next/server';

import { readBodyFields } from '../../../../../lib/api/friends';
import { withFriendsWebActor } from '../../../../../lib/api/friends-web';
import { getCircleAndInvite, renameCircle } from '../../../../../lib/friends';

type Context = { params: Promise<{ circleId: string }> };

/**
 * This circle, and for the person in charge whether it has a live link. `null` for one
 * the visitor isn't in, like one that doesn't exist.
 */
export async function GET(request: NextRequest, { params }: Context): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) =>
    NextResponse.json(await getCircleAndInvite({ ...actor, ...await params })));
}

/** Renames this circle, for the person in charge of it. */
export async function PATCH(request: NextRequest, { params }: Context): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => {
    const { circleId } = await params;
    const { name } = await readBodyFields(request);

    return NextResponse.json({ circle: await renameCircle({ ...actor, circleId, name }) });
  });
}
