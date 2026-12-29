import { NextResponse, type NextRequest } from 'next/server';

import { readBodyFields } from '../../../lib/api/friends';
import { withFriendsWebActor } from '../../../lib/api/friends-web';
import { createCircle, getCircleAndInvite, renameCircle } from '../../../lib/friends';

/** The visitor's first circle, or `null`, and for the person in charge whether it has a live link. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) =>
    NextResponse.json(await getCircleAndInvite({ ...actor, circleId: null })));
}

/** Starts a circle with the visitor as its first member. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => {
    const { memberName, name } = await readBodyFields(request);

    return NextResponse.json(
      { circle: await createCircle({ ...actor, isAnother: false, memberName, name }) },
      { status: 201 },
    );
  });
}

/** Renames the circle, for the person in charge. */
export async function PATCH(request: NextRequest): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => {
    const { name } = await readBodyFields(request);

    return NextResponse.json({ circle: await renameCircle({ ...actor, circleId: null, name }) });
  });
}
