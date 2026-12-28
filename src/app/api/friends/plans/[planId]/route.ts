import { NextResponse, type NextRequest } from 'next/server';

import { withFriendsWebActor } from '../../../../../lib/api/friends-web';
import { cancelPlan, getPlan } from '../../../../../lib/friends/plans';

type Context = { params: Promise<{ planId: string }> };

/** One plan, also when it is over. Never looks up showtimes. */
export async function GET(request: NextRequest, { params }: Context): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) =>
    NextResponse.json({ plan: await getPlan({ ...actor, ...await params }) }));
}

/** Cancels the plan for everyone, for the person who runs it. */
export async function DELETE(request: NextRequest, { params }: Context): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => {
    await cancelPlan({ ...actor, ...await params });

    return new NextResponse(null, { status: 204 });
  });
}
