/**
 * How the website and the app learn that a lookup failed because a service such
 * as TMDb limits how much we may ask. Safe to use in the browser.
 */
export const RATE_LIMITED = 'rate_limited';

export const TOO_MANY_LOOKUPS =
  'Too many movie lookups are happening right now. Wait a minute, then try again.';

export class RateLimitedError extends Error {}

/** What to throw for an answer that isn't ok. */
export async function readRequestError(response: Response): Promise<Error> {
  const body = await response.json().catch(() => null) as { code?: unknown } | null;

  return body?.code === RATE_LIMITED
    ? new RateLimitedError(TOO_MANY_LOOKUPS)
    : new Error('The request failed.');
}
