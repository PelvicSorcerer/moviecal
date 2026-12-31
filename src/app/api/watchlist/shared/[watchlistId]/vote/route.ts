import { webVoteRoutes } from '../../../../../../lib/api/vote-routes-web';

/** A theater vote looks up showtimes, one lookup after the other. */
export const maxDuration = 300;

/** Tonight's vote, or null. */
export const GET = webVoteRoutes.vote;

/** Starts tonight's vote, or opens the one that is going. */
export const POST = webVoteRoutes.start;
