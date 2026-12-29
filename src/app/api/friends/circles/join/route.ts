import { NextResponse, type NextRequest } from 'next/server';

import { readBodyFields } from '../../../../../lib/api/friends';
import { withFriendsWebActor } from '../../../../../lib/api/friends-web';
import { joinCircle } from '../../../../../lib/friends';

/** Joins the visitor to the circle behind an invite link, also when they are in others. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => {
    const { memberName, token } = await readBodyFields(request);

    return NextResponse.json(await joinCircle({ ...actor, isAnother: true, memberName, token }));
  });
}
