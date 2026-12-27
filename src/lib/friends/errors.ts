export type FriendsErrorCode =
  | 'invalid_input'
  | 'access_denied'
  | 'member_not_found'
  | 'invite_unavailable'
  | 'already_in_circle'
  | 'circle_full'
  | 'plan_not_found'
  | 'movie_not_found'
  | 'movie_unavailable'
  | 'time_past'
  | 'too_many_times'
  | 'try_again';

const STATUS: Record<FriendsErrorCode, number> = {
  invalid_input: 400,
  access_denied: 403,
  member_not_found: 404,
  invite_unavailable: 404,
  already_in_circle: 409,
  circle_full: 409,
  plan_not_found: 404,
  movie_not_found: 404,
  movie_unavailable: 503,
  time_past: 409,
  too_many_times: 409,
  try_again: 503,
};

/** A refusal the app can tell apart by its `code`. */
export class FriendsError extends Error {
  readonly status: number;

  constructor(readonly code: FriendsErrorCode, message: string) {
    super(message);
    this.name = 'FriendsError';
    this.status = STATUS[code];
  }
}

/**
 * The same for someone in no circle and for a member who is not in charge, so it
 * says nothing about any circle.
 */
export const accessDenied = () =>
  new FriendsError('access_denied', 'Friends circle access denied.');

/** The same for a plan that doesn't exist, was cancelled, or isn't the caller's to see. */
export const planNotFound = () => new FriendsError('plan_not_found', 'Movie plan not found.');
