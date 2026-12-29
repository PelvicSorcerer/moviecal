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
  try_again: 503,
};

/** A refusal the app can tell apart by its `code`. */
export class VoteError extends Error {
  readonly status: number;

  constructor(readonly code: VoteErrorCode, message: string) {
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
