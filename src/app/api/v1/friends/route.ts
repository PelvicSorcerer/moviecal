import { NextResponse } from 'next/server';

import { readBodyFields, withFriendsActor } from '../../../../lib/api/friends';
import { createCircle, getCircle, renameCircle } from '../../../../lib/friends';

/** The caller's circle, or `null` when they are in none. */
export async function GET(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) =>
    NextResponse.json({ circle: await getCircle(actor) }));
}

/** Creates a circle with the caller as its first member. */
export async function POST(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { memberName, name } = await readBodyFields(request);

    return NextResponse.json(
      { circle: await createCircle({ ...actor, isAnother: false, memberName, name }) },
      { status: 201 },
    );
  });
}

/** Renames the circle, for the person in charge. */
export async function PATCH(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { name } = await readBodyFields(request);

    return NextResponse.json({ circle: await renameCircle({ ...actor, circleId: null, name }) });
  });
}
