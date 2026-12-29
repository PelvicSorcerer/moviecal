import { NextResponse } from 'next/server';

import { readBodyFields, withFriendsActor } from '../../../../../lib/api/friends';
import { createCircle, listCircles } from '../../../../../lib/friends';

/** Every circle the caller is in, the one they joined first at the top. */
export async function GET(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) =>
    NextResponse.json({ circles: await listCircles(actor) }));
}

/** Creates a circle with the caller as its first member, also when they are in others. */
export async function POST(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { memberName, name } = await readBodyFields(request);

    return NextResponse.json(
      { circle: await createCircle({ ...actor, isAnother: true, memberName, name }) },
      { status: 201 },
    );
  });
}
