import { NextResponse, type NextRequest } from 'next/server';

import { readBodyFields } from '../../../../lib/api/friends';
import { withFriendsWebActor } from '../../../../lib/api/friends-web';
import { listPlans, startPlan } from '../../../../lib/friends/plans';

/** The visitor's current plans. Never looks up showtimes. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) =>
    NextResponse.json({ plans: await listPlans(actor) }));
}

/** Starts a plan under the id the page chose. Safe to repeat. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  return withFriendsWebActor(request, async (actor) => {
    const { id, memberIds, timeZone, times, tmdbId } = await readBodyFields(request);

    return NextResponse.json(
      { plan: await startPlan({ ...actor, id, memberIds, timeZone, times, tmdbId }) },
      { status: 201 },
    );
  });
}
