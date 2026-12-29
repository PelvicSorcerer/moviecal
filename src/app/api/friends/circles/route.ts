import { NextResponse, type NextRequest } from 'next/server';

import { withFriendsWebActor } from '../../../../lib/api/friends-web';
import { listCircles } from '../../../../lib/friends';

/** Every circle the visitor is in, the one they joined first at the top. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) =>
    NextResponse.json({ circles: await listCircles(actor) }));
}
