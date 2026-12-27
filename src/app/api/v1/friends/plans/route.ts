import { NextResponse } from 'next/server';

import { readBodyFields, withFriendsActor } from '../../../../../lib/api/friends';
import { listPlans, startPlan } from '../../../../../lib/friends/plans';

/** The caller's current plans. Never looks up showtimes. */
export async function GET(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) =>
    NextResponse.json({ plans: await listPlans(actor) }));
}

/** Starts a plan under the id the app chose. Safe to repeat. */
export async function POST(request: Request): Promise<NextResponse> {
  return withFriendsActor(request, async (actor) => {
    const { id, memberIds, timeZone, times, tmdbId } = await readBodyFields(request);

    return NextResponse.json(
      { plan: await startPlan({ ...actor, id, memberIds, timeZone, times, tmdbId }) },
      { status: 201 },
    );
  });
}
