import { v1VoteRoutes } from '../../../../../../lib/api/vote-routes';

/** Tonight's pick, or null. */
export const GET = v1VoteRoutes.pick;

/** Picks a movie for tonight. */
export const PUT = v1VoteRoutes.setPick;
