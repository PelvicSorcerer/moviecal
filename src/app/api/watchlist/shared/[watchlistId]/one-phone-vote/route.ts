import { webVoteRoutes } from '../../../../../../lib/api/vote-routes-web';

/** A theater vote looks up showtimes, one lookup after the other. */
export const maxDuration = 300;

/** Movies for a vote on one phone. Saves nothing. */
export const POST = webVoteRoutes.chooseForOnePhone;
