import { webVoteRoutes } from '../../../../../../lib/api/vote-routes-web';

/** Tonight's pick, or null. */
export const GET = webVoteRoutes.pick;

/** Picks a movie for tonight. */
export const PUT = webVoteRoutes.setPick;
