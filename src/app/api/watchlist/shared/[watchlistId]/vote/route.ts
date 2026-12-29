import { webVoteRoutes } from '../../../../../../lib/api/vote-routes-web';

/** Tonight's vote, or null. */
export const GET = webVoteRoutes.vote;

/** Starts tonight's vote, or opens the one that is going. */
export const POST = webVoteRoutes.start;
