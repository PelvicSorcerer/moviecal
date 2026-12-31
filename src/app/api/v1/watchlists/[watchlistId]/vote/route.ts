import { v1VoteRoutes } from '../../../../../../lib/api/vote-routes';

/** A theater vote looks up showtimes, one lookup after the other. */
export const maxDuration = 300;

/** Tonight's vote, or null. */
export const GET = v1VoteRoutes.vote;

/** Starts tonight's vote, or opens the one that is going. */
export const POST = v1VoteRoutes.start;
