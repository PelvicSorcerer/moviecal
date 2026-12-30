import { isZipCode } from '../lib/showtimes/shared';

/**
 * The ZIP codes the website knows: the home ZIP saved with the account, the last one
 * searched in this browser, and the one nearest to where the person is. Browser only.
 */

const BROWSER_ZIP_KEY = 'moviecal:showtimes-zip';
const REQUEST_TIMEOUT_MS = 10_000;

/** An error whose message is written for the person. */
export class ZipMessageError extends Error {}

// Storage can be turned off in the browser. The ZIP code is then asked for each time.
export function readBrowserZip(): string {
  try {
    const zip = window.localStorage.getItem(BROWSER_ZIP_KEY) ?? '';
    return isZipCode(zip) ? zip : '';
  } catch {
    return '';
  }
}

export function saveBrowserZip(zip: string) {
  try {
    window.localStorage.setItem(BROWSER_ZIP_KEY, zip);
  } catch {
    // It still works for this visit.
  }
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(path, {
    ...init, cache: 'no-store', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (response.ok) return response;

  // A ZIP code nobody knows, or a place with none nearby: the answer says what to do.
  const body = response.status === 422
    ? await response.json().catch(() => null) as { error?: unknown } | null
    : null;

  throw typeof body?.error === 'string' ? new ZipMessageError(body.error) : new Error('The request failed.');
}

async function readZip(response: Response): Promise<string | null> {
  const { zip } = await response.json() as { zip: unknown };

  if (zip === null || (typeof zip === 'string' && isZipCode(zip))) return zip;
  throw new Error('The answer has no ZIP code.');
}

const withJson = (method: string, body: unknown): RequestInit => ({
  body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, method,
});

/** Null when none is saved. Throws when that can't be told. */
export const loadHomeZip = async () => readZip(await request('/api/home-zip'));

/** Only for the person's own tap on a button that says so. */
export async function saveHomeZip(zip: string): Promise<void> {
  await request('/api/home-zip', withJson('PUT', { zip }));
}

export async function removeHomeZip(): Promise<void> {
  await request('/api/home-zip', { method: 'DELETE' });
}

const LOCATION_PROBLEMS: Record<number, string> = {
  1: 'Your browser didn’t share your location. Allow it for this site in your browser’s settings, or enter a ZIP code.',
  2: 'Your location isn’t available right now. Enter a ZIP code instead.',
  3: 'Finding your location took too long. Try again, or enter a ZIP code.',
};

function locate(): Promise<GeolocationCoordinates> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new ZipMessageError('This browser can’t share your location. Enter a ZIP code instead.'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve(coords),
      ({ code }) => reject(new ZipMessageError(LOCATION_PROBLEMS[code] ?? LOCATION_PROBLEMS[2])),
      { enableHighAccuracy: false, maximumAge: 5 * 60_000, timeout: REQUEST_TIMEOUT_MS },
    );
  });
}

/** About a kilometer, which is plenty for finding a ZIP code. */
const round = (degrees: number) => Math.round(degrees * 100) / 100;

/**
 * Asks the browser where the person is, so call it only when they tap a button for that.
 * Always throws a `ZipMessageError`. Never settles if they leave the browser's question open.
 */
export async function findZipHere(): Promise<string> {
  const { latitude, longitude } = await locate();

  try {
    const zip = await readZip(await request('/api/nearest-zip', withJson('POST', {
      latitude: round(latitude), longitude: round(longitude),
    })));

    if (zip) return zip;
  } catch (error) {
    if (error instanceof ZipMessageError) throw error;
  }

  throw new ZipMessageError('We couldn’t find the ZIP code for your location. Try again, or enter a ZIP code.');
}
