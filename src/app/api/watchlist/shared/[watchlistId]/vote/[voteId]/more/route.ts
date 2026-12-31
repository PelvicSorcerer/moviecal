import { webVoteRoutes } from '../../../../../../../../lib/api/vote-routes-web';

/** A theater vote looks up showtimes, one lookup after the other. */
export const maxDuration = 300;

/** Adds the next movies once everyone has finished. */
export const POST = webVoteRoutes.more;
