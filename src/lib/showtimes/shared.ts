/**
 * What the showtimes screen and its sources agree on. Safe to use in the browser.
 * Each source turns its own service's answer into these shapes.
 */

export type ShowtimesSourceId = 'amc';

export const SHOWTIMES_SOURCE_NAMES: Record<ShowtimesSourceId, string> = { amc: 'AMC' };

export interface Showing {
  id: string;
  /** The theater's own clock, as YYYY-MM-DDTHH:mm with no offset. */
  startsAt: string;
  /** Such as "IMAX" or "Dolby Cinema". */
  format: string | null;
  /** The theater's page for this showing. Null when it cannot be booked. */
  bookingUrl: string | null;
  soldOut: boolean;
}

export interface TheaterShowtimes {
  id: string;
  name: string;
  city: string | null;
  distanceMiles: number | null;
  showings: Showing[];
}

export interface ShowtimesSourceResult {
  source: ShowtimesSourceId;
  /** "unknown-area" means the source does not know the ZIP code. */
  status: 'ok' | 'unknown-area' | 'unavailable';
  /** Only theaters that show the movie that day. */
  theaters: TheaterShowtimes[];
}

export interface ShowtimesResponse {
  sources: ShowtimesSourceResult[];
}

export interface ShowtimesQuery {
  movie: { imdbId?: string; releaseDate: string | null; title: string };
  /** YYYY-MM-DD */
  date: string;
  zip: string;
}

/**
 * Wider than the run "soonest first" assumes (THEATRICAL_RUN_DAYS): asking about
 * a movie that has left costs nothing, and hits stay for months.
 */
const DAYS_AFTER_RELEASE = 90;
const DAYS_BEFORE_RELEASE = 30;

function addDays(date: string, days: number): string {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

export function mayBeInTheaters(releaseDate: string | null, today: string): boolean {
  return releaseDate !== null
    && releaseDate >= addDays(today, -DAYS_AFTER_RELEASE)
    && releaseDate <= addDays(today, DAYS_BEFORE_RELEASE);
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
