import { NextResponse } from 'next/server';

import {
  WatchlistAccessError,
  WatchlistDataError,
  WatchlistInputError,
  WatchlistNotFoundError,
  WatchlistOrderChangedError,
  WatchlistOrderOwnerOnlyError,
} from '../watchlist';

/**
 * Constructs a JSON error response with shape `{ error: message }`, and a `code`
 * when a client has to tell this failure from others with the same status. `resetsAt`
 * is when trying again can help, ISO 8601.
 */
export function apiError(message: string, status: number, code?: string, resetsAt?: string): NextResponse {
  return NextResponse.json(
    { error: message, ...(code ? { code } : {}), ...(resetsAt ? { resetsAt } : {}) }, { status },
  );
}

/**
 * Maps known watchlist domain errors to the appropriate HTTP error response.
 * Returns 400 for WatchlistInputError, 404 for WatchlistNotFoundError,
 * 403 for WatchlistAccessError, with a `code` for WatchlistOrderOwnerOnlyError,
 * 409 with a `code` for WatchlistOrderChangedError, 500 for WatchlistDataError, and a generic
 * 500 for any other error.
 *
 * Unexpected exceptions are absorbed here and mapped to a generic 500 JSON response.
 * They are not re-thrown, so Next.js error propagation does not fire for these cases.
 * If monitoring is added later, instrument this fallback branch.
 */
export function handleDomainError(error: unknown): NextResponse {
  // Before WatchlistAccessError, which it is a kind of.
  if (error instanceof WatchlistOrderChangedError || error instanceof WatchlistOrderOwnerOnlyError) {
    return apiError(error.message, error.status, error.code);
  }

  if (
    error instanceof WatchlistInputError
    || error instanceof WatchlistNotFoundError
    || error instanceof WatchlistAccessError
    || error instanceof WatchlistDataError
  ) {
    return apiError(error.message, error.status);
  }

  return apiError('Internal server error.', 500);
}
