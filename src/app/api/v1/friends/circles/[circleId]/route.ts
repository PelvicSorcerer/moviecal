import { NextResponse } from 'next/server';

import { readBodyFields, withFriendsActor } from '../../../../../../lib/api/friends';
import { renameCircle } from '../../../../../../lib/friends';

/** Renames this circle, for the person in charge of it. */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ circleId: string }> },
): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { circleId } = await params;
    const { name } = await readBodyFields(request);

    return NextResponse.json({ circle: await renameCircle({ ...actor, circleId, name }) });
  });
}
