import { NextResponse } from 'next/server';

import { apiError } from '../../../../lib/api/response';
import { isAuthorizedCronRequest } from '../../../../lib/cron/authorize';
import { CronEnvironmentError } from '../../../../lib/cron/env';
import { findPlayingMovies, readApiCinemaKey } from '../../../../lib/showtimes/api-cinema';
import { checkAreasNearHomes, LOOKUPS_KEPT_FOR_PEOPLE } from '../../../../lib/showtimes/check-areas';
import { LookupBudget } from '../../../../lib/showtimes/lookup-budget';
import { isTheaterCheckDue } from '../../../../lib/showtimes/theater-status';
import { createServerSupabaseServiceRoleClient } from '../../../../lib/supabase/server';
import { readTheaterCheck, saveTheaterCheck } from '../../../../lib/supabase/theater-checks';

/** A day with many lookups takes a while, one after the other. */
export const maxDuration = 300;

/** The areas around home ZIP codes. Their failure never fails the US check. */
async function checkAreas(...args: Parameters<typeof checkAreasNearHomes>): Promise<void> {
  try {
    await checkAreasNearHomes(...args);
  } catch (error) {
    console.error('The local theater checks failed:', error instanceof Error ? error.message : 'unknown error');
  }
}

/**
 * Checks which movies are playing in US theaters, then in the areas around people's
 * home ZIP codes. It is called every day, but only asks when a check is due, so a
 * failed one is tried again the next day. A failure leaves the stored check as it was,
 * and a failed US check leaves the areas for the next day, because it goes first.
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    if (!isAuthorizedCronRequest(request)) {
      return apiError('Unauthorized.', 401);
    }

    if (!readApiCinemaKey()) {
      return apiError('Showtimes are not set up.', 503);
    }

    const adminClient = createServerSupabaseServiceRoleClient();
    const now = new Date();
    const last = await readTheaterCheck(adminClient);

    if (!isTheaterCheckDue(last, now)) {
      await checkAreas(adminClient, { lookupsLeft: null, now });

      return NextResponse.json({ checked: false, checkedAt: last?.checkedAt });
    }

    const budget = new LookupBudget(LOOKUPS_KEPT_FOR_PEOPLE);
    const playing = await findPlayingMovies(budget);
    await saveTheaterCheck(adminClient, { ...playing, checkedAt: now.toISOString() });
    await checkAreas(adminClient, { lookupsLeft: budget.left, now });

    return NextResponse.json({
      checked: true,
      checkedAt: now.toISOString(),
      playingMovies: playing.playingTmdbIds.size,
      unmatchedTitles: playing.unmatchedTitles.size,
    });
  } catch (error) {
    if (error instanceof CronEnvironmentError) {
      return apiError('The theater check is unavailable until cron auth is configured.', 503);
    }

    console.error('The theater check failed:', error instanceof Error ? error.message : 'unknown error');

    return apiError('The theater check failed.', 502);
  }
}
