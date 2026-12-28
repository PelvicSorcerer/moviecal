import { NextResponse } from 'next/server';

import { readBodyFields, withFriendsActor } from '../../../../../../lib/api/friends';
import { joinCircle } from '../../../../../../lib/friends';

/** Joins the caller to the circle behind a link, also when they are in others. */
export async function POST(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { memberName, token } = await readBodyFields(request);

    return NextResponse.json(await joinCircle({ ...actor, isAnother: true, memberName, token }));
  });
}
