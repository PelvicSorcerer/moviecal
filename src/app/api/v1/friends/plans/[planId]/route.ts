import { NextResponse } from 'next/server';

import { withFriendsActor } from '../../../../../../lib/api/friends';
import { cancelPlan, getPlan } from '../../../../../../lib/friends/plans';

type Context = { params: Promise<{ planId: string }> };

/** One plan, also when it is over. Never looks up showtimes. */
export async function GET(request: Request, { params }: Context): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) =>
    NextResponse.json({ plan: await getPlan({ ...actor, ...await params }) }));
}

/** Cancels the plan for everyone, for the person who runs it. */
export async function DELETE(request: Request, { params }: Context): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    await cancelPlan({ ...actor, ...await params });

    return new NextResponse(null, { status: 204 });
  });
}
