export type VoteErrorCode =
  | 'invalid_input'
  | 'list_not_found'
  | 'member_not_found'
  | 'movie_not_found'
  | 'no_movies'
  | 'try_again';

const STATUS: Record<VoteErrorCode, number> = {
  invalid_input: 400,
  list_not_found: 404,
  member_not_found: 404,
  movie_not_found: 404,
  no_movies: 409,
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

export const tryAgain = () =>
  new VoteError('try_again', 'Something is changing on this list right now. Try again.');
