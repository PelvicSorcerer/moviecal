import { NextResponse } from 'next/server';

import { apiError } from '../../../../lib/api/response';
import { isAuthorizedCronRequest } from '../../../../lib/cron/authorize';
import { CronEnvironmentError } from '../../../../lib/cron/env';
import { findPlayingMovies, readApiCinemaKey } from '../../../../lib/showtimes/api-cinema';
import { isTheaterCheckDue } from '../../../../lib/showtimes/theater-status';
import { createServerSupabaseServiceRoleClient } from '../../../../lib/supabase/server';
import { readTheaterCheck, saveTheaterCheck } from '../../../../lib/supabase/theater-checks';

/**
 * Checks which movies are playing in US theaters. It is called every day, but
 * only asks when a check is due, so a failed one is tried again the next day.
 * A failure leaves the stored check as it was.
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
      return NextResponse.json({ checked: false, checkedAt: last?.checkedAt });
    }

    const playing = await findPlayingMovies();
    await saveTheaterCheck(adminClient, { ...playing, checkedAt: now.toISOString() });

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
