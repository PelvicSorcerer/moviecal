/**
 * What the showtimes screen and its sources agree on. Safe to use in the browser.
 * Each source turns its own service's answer into these shapes.
 */

export type ShowtimesSourceId = 'amc' | 'api-cinema';

/** As in "AMC times aren't available right now." */
export const SHOWTIMES_SOURCE_NAMES: Record<ShowtimesSourceId, string> = {
  amc: 'AMC',
  'api-cinema': 'Other theater',
};

/** Sources whose terms ask for a visible credit wherever their times are shown. */
export const SHOWTIMES_CREDITS: Partial<Record<ShowtimesSourceId, { name: string; url: string }>> = {
  'api-cinema': { name: 'API Cinéma', url: 'https://api-cinema.com' },
};

/** How far from the ZIP code a theater still counts as nearby. */
export const SHOWTIMES_RADIUS_MILES = 30;

export interface Showing {
  id: string;
  /** The theater's own clock, as YYYY-MM-DDTHH:mm with no offset. */
  startsAt: string;
  /** Such as "IMAX" or "Dolby Cinema". */
  format: string | null;
  /** In the source's own words, such as "Auditorium 11". Null when it doesn't say. */
  auditorium: string | null;
  /** The theater's page for this showing. Null when it cannot be booked. */
  bookingUrl: string | null;
  soldOut: boolean;
}

export interface TheaterShowtimes {
  id: string;
  name: string;
  city: string | null;
  distanceMiles: number | null;
  /** The theater's own ticket page, for showings without a booking page. */
  ticketsUrl?: string | null;
  showings: Showing[];
}

export interface ShowtimesSourceResult {
  source: ShowtimesSourceId;
  /**
   * "unknown-area" means the source does not know the ZIP code. "limit-reached"
   * means it answers no more searches until `resetsAt`. "busy" means it got too
   * many at once, and answers again within minutes.
   */
  status: 'ok' | 'unknown-area' | 'limit-reached' | 'busy' | 'unavailable';
  /** With "limit-reached": when searches start again, as an ISO 8601 moment. */
  resetsAt?: string;
  /** There were too many showings nearby to list them all. */
  isPartial?: boolean;
  /**
   * No nearby theater was found, but the search didn't reach all of them, or some list a
   * movie that may be this one. Never say then that there are no showtimes.
   */
  isUncertain?: boolean;
  /** Only nearby theaters that show the movie that day. */
  theaters: TheaterShowtimes[];
  /**
   * With no nearby theater, the closest one farther away among those the source
   * already had in its answer. There may be closer ones it did not search.
   */
  nearestFarther?: TheaterShowtimes;
}

/** Thrown by a source whose service refuses because it was asked too often just now. */
export class ShowtimesBusyError extends Error {}

export interface ShowtimesResponse {
  sources: ShowtimesSourceResult[];
}

export interface ShowtimesQuery {
  movie: {
    imdbId?: string;
    releaseDate: string | null;
    /** In minutes, when known. */
    runtime?: number;
    title: string;
    tmdbId: number;
  };
  /** YYYY-MM-DD */
  date: string;
  zip: string;
  /** API Cinéma's latest US check has a movie with this title playing without a TMDb id. */
  titleLacksId?: boolean;
}

/** The first and last day a movie may have showtimes, both YYYY-MM-DD. */
export interface ShowtimesDates {
  from: string;
  until: string;
}

/**
 * Where a movie stands with US theaters, by the latest check of what is playing:
 * - `playing`: it has showtimes ahead somewhere, advance sales included.
 * - `upcoming`: it is not out yet, and nothing is on sale.
 * - `left`: it is out, and a check since then found no showtimes.
 * - `unknown`: it is out, and no check can tell. Never say that it has left.
 */
export type TheaterStatus = 'playing' | 'upcoming' | 'left' | 'unknown';

/**
 * Whether a movie plays near the signed-in person's home ZIP code, by the latest check
 * of the theaters around it. `unknown` also covers a person without a home ZIP code.
 */
export interface NearHome {
  /** The day of that check, YYYY-MM-DD in UTC. Null while the status is unknown. */
  checkedOn: string | null;
  status: 'yes' | 'no' | 'unknown';
}

export function isZipCode(value: string): boolean {
  return /^\d{5}$/.test(value);
}

export function isCalendarDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00.000Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(date.getTime())
    && date.toISOString().startsWith(value);
}

export const SHOWTIMES_BUSY = 'Too many people are looking up showtimes right now. Wait a few minutes, then try again.';

/** Such as "on Sunday, January 3, at 6:00 PM", on the visitor's own clock. */
export function describeReset(resetsAt: string): string {
  const moment = new Date(resetsAt);
  const day = moment.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const time = moment.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    .replace(/\s/g, ' ');

  return `on ${day}, at ${time}`;
}

/** "7:05 PM", with the date added for a showing after midnight. */
export function formatShowingTime(startsAt: string, date: string): string {
  // The time is already local to the theater, so UTC here only keeps it as it is.
  const time = new Date(`${startsAt}:00.000Z`);
  const options = { timeZone: 'UTC' } as const;
  const clock = time.toLocaleTimeString('en-US', { ...options, hour: 'numeric', minute: '2-digit' })
    .replace(/\s/g, ' ');

  return startsAt.startsWith(date)
    ? clock
    : `${clock}, ${time.toLocaleDateString('en-US', { ...options, month: 'short', day: 'numeric' })}`;
}
