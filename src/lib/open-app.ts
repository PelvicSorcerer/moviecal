/** Where a sign-up that began in the iPhone app ends. */
export const OPEN_APP_PATH = '/open-app';

/**
 * Opens the iPhone app, and does nothing else there. It borrows the scheme the
 * app registers for Google sign-in (ios/Moviecal/Info.plist), because Safari
 * keeps a universal link that is tapped on its own domain. Another app could
 * claim the same scheme, so never add a token or anything about the person.
 */
export const OPEN_APP_URL =
  'com.googleusercontent.apps.111751507196-8bqeh1una2667gfuv1g5da5c8ror1v3g://open';

export const isIPhone = (userAgent: string | null) => /\biPhone\b/.test(userAgent ?? '');

/**
 * Where a sign-up ends when its link did not say. The app opens /sign-up without
 * `next`, and this site's own links always carry it. An iPad usually calls
 * itself a Mac, so most of those are missed.
 */
export const defaultSignUpEnd = (userAgent: string | null) =>
  (/\b(iPhone|iPad)\b/.test(userAgent ?? '') ? OPEN_APP_PATH : undefined);
