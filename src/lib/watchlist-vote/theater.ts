import { SHOWTIMES_CREDITS, type ShowtimesSourceId } from '../showtimes/shared';
import type { ShowtimesCredit, VoteShowing } from './types';

/** How many searches of theaters a person can cause in a day (UTC). Kept answers don't count. */
export const THEATER_LOOKUPS_PER_PERSON_A_DAY = 5;

export const creditsFor = (showings: VoteShowing[]): ShowtimesCredit[] =>
  [...new Set(showings.map(({ source }) => source))]
    .flatMap((source) => SHOWTIMES_CREDITS[source as ShowtimesSourceId] ?? []);
