import { NextResponse } from 'next/server';

import { readBodyFields, withFriendsActor } from '../../../../../lib/api/friends';
import { joinCircle } from '../../../../../lib/friends';

/** Joins the caller to the circle behind a link, with the name they typed. */
export async function POST(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { memberName, token } = await readBodyFields(request);

    return NextResponse.json(await joinCircle({
      ...actor, isAnother: false, memberName, token,
    }));
  });
}
