import { NextResponse, type NextRequest } from 'next/server';

import { readBodyFields } from '../../../../lib/api/friends';
import { withFriendsWebActor } from '../../../../lib/api/friends-web';
import { createCircle, listCircles } from '../../../../lib/friends';

/** Every circle the visitor is in, the one they joined first at the top. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) =>
    NextResponse.json({ circles: await listCircles(actor) }));
}

/** Starts a circle with the visitor as its first member, also when they are in others. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => {
    const { memberName, name } = await readBodyFields(request);

    return NextResponse.json(
      { circle: await createCircle({ ...actor, isAnother: true, memberName, name }) },
      { status: 201 },
    );
  });
}
