export interface HeaderReader {
  get(name: string): string | null | undefined;
}

function readForwardedValue(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }

  const firstValue = value.split(',')[0]?.trim();

  return firstValue || null;
}

export function readRequestOrigin(headers: HeaderReader): string {
  const host =
    readForwardedValue(headers.get('x-forwarded-host')) ??
    readForwardedValue(headers.get('host'));

  if (!host) {
    throw new Error('Could not determine request host.');
  }

  const protocol =
    readForwardedValue(headers.get('x-forwarded-proto')) ?? 'http';

  if (protocol !== 'http' && protocol !== 'https') {
    throw new Error('Could not determine request protocol.');
  }

  return `${protocol}://${host}`;
}

/**
 * Whether a page on this exact address sent the request. Browsers name the page's
 * origin on every form `POST`, so a request without one is refused.
 */
export function isSameOriginRequest(headers: HeaderReader): boolean {
  return headers.get('origin') === readRequestOrigin(headers);
}

/** The address to give people. */
export const PUBLIC_SITE_ORIGIN = 'https://moviecal.pelvicsorcerer.com';

/** Production's former address. It keeps serving, so requests still arrive on it. */
const FORMER_SITE_HOST = 'moviecal-nine.vercel.app';

/**
 * The origin for a link people keep or send on (calendar subscription, invite).
 * Do not use it for sign-in return addresses: their cookies belong to the
 * address the person started on.
 */
export function toShareableOrigin(origin: string): string {
  return new URL(origin).host === FORMER_SITE_HOST ? PUBLIC_SITE_ORIGIN : origin;
}
