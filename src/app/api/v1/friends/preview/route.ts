import { NextResponse } from 'next/server';

import { readBodyFields, withFriendsActor } from '../../../../../lib/api/friends';
import { previewInvite } from '../../../../../lib/friends';

/** Shows what a link leads to. A POST only to keep the token out of the URL. */
export async function POST(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { token } = await readBodyFields(request);

    return NextResponse.json(await previewInvite({ ...actor, token }));
  });
}
