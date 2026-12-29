export class WatchlistInputError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'WatchlistInputError';
  }
}

export class WatchlistNotFoundError extends Error {
  readonly status = 404;

  constructor(message: string) {
    super(message);
    this.name = 'WatchlistNotFoundError';
  }
}

export class WatchlistAccessError extends Error {
  readonly status = 403;

  constructor(
    message: string,
    readonly reason: 'forbidden' | 'not_found' = 'forbidden',
  ) {
    super(message);
    this.name = 'WatchlistAccessError';
  }
}

/** The person is on the list, but its owner keeps changes to its order to themselves. */
export class WatchlistOrderOwnerOnlyError extends WatchlistAccessError {
  readonly code = 'only_owner_can_change';

  constructor() {
    super('Only the list’s owner can change its order.');
    this.name = 'WatchlistOrderOwnerOnlyError';
  }
}

/** The order isn't what the client thinks it is. It should read the list again. */
export class WatchlistOrderChangedError extends Error {
  readonly code = 'after_item_not_placed';
  readonly status = 409;

  constructor() {
    super('The movie to go after is no longer in the order.');
    this.name = 'WatchlistOrderChangedError';
  }
}

export class WatchlistDataError extends Error {
  readonly status = 500;

  constructor(message: string) {
    super(message);
    this.name = 'WatchlistDataError';
  }
}
