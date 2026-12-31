export type VoteErrorCode =
  | 'invalid_input'
  | 'not_in_vote'
  | 'list_not_found'
  | 'member_not_found'
  | 'movie_not_found'
  | 'name_required'
  | 'no_movies'
  | 'vote_over'
  | 'answers_closed'
  | 'answers_missing'
  | 'movie_ran_out'
  | 'nothing_playing'
  | 'unknown_zip'
  | 'too_many_lookups'
  | 'showtimes_limit_reached'
  | 'showtimes_busy'
  | 'showtimes_unavailable'
  | 'try_again';

const STATUS: Record<VoteErrorCode, number> = {
  invalid_input: 400,
  not_in_vote: 403,
  list_not_found: 404,
  member_not_found: 404,
  movie_not_found: 404,
  name_required: 409,
  no_movies: 409,
  vote_over: 409,
  answers_closed: 409,
  answers_missing: 409,
  movie_ran_out: 409,
  nothing_playing: 409,
  unknown_zip: 400,
  too_many_lookups: 429,
  showtimes_limit_reached: 503,
  showtimes_busy: 503,
  showtimes_unavailable: 503,
  try_again: 503,
};

/** A refusal the app can tell apart by its `code`. */
export class VoteError extends Error {
  readonly status: number;

  /** `resetsAt` is when trying again can help, ISO 8601, where that is known. */
  constructor(readonly code: VoteErrorCode, message: string, readonly resetsAt?: string) {
    super(message);
    this.name = 'VoteError';
    this.status = STATUS[code];
  }
}

/** The same for a list that doesn't exist, a personal one, and one the caller isn't on. */
export const listNotFound = () => new VoteError('list_not_found', 'Watchlist not found.');

export const voteOver = () => new VoteError('vote_over', 'This vote is over.');

export const tryAgain = () =>
  new VoteError('try_again', 'Something is changing on this list right now. Try again.');
