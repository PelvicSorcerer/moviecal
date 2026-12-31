import type { ShowtimesDates } from './shared';

/** TMDb's release types. Premieres (1) are left out: festivals say nothing about either. */
const LIMITED = 2;
const WIDE = 3;
const HOME = [4, 5, 6]; // Digital, physical and TV

/**
 * Long, because hits stay for months. These days only decide while it is not known
 * whether the movie is playing (`readTheaterStatus`).
 */
const DAYS_AFTER_RELEASE = 90;
const DAYS_BEFORE_RELEASE = 30;
/** How long a limited run is given when the movie comes out at home during it. */
const LIMITED_RUN_DAYS = 14;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function addDays(date: string, days: number): string {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

/**
 * TMDb's `release_dates` with only the US in it. Showtimes are looked up by US ZIP
 * code, and every country together would make each stored movie much larger.
 */
export function keepUsReleases(releaseDates: unknown): unknown {
  return isRecord(releaseDates) && Array.isArray(releaseDates.results)
    ? { results: releaseDates.results.filter((entry) => isRecord(entry) && entry.iso_3166_1 === 'US') }
    : undefined;
}

/** The days of the US releases of some types, in TMDb movie details. Earliest first. */
function readUsReleaseDays(details: unknown, types: number[]): string[] {
  const kept = isRecord(details) ? keepUsReleases(details.release_dates) : undefined;
  const entries = isRecord(kept) ? kept.results as Record<string, unknown>[] : [];

  return entries.flatMap((entry) => (Array.isArray(entry.release_dates) ? entry.release_dates : []))
    .flatMap((release) => {
      const day = isRecord(release) && types.includes(release.type as number)
        && typeof release.release_date === 'string' ? release.release_date.slice(0, 10) : '';

      return /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) ? [day] : [];
    }).sort();
}

/** The first day of a US release for watching at home, in TMDb movie details. */
export const readFirstHomeRelease = (details: unknown): string | null =>
  readUsReleaseDays(details, HOME)[0] ?? null;

/**
 * The first and last day a movie may have showtimes, from its release date and the
 * US releases in its TMDb details. Null when it never will.
 *
 * A digital release does not end a wide run: big movies are often in theaters and
 * for sale at home at once. A movie without US releases goes by its date alone.
 */
export function readShowtimesDates(
  releaseDate: string | null,
  details: unknown,
): ShowtimesDates | null {
  if (!releaseDate) {
    return null;
  }

  const from = addDays(releaseDate, -DAYS_BEFORE_RELEASE);
  const until = addDays(releaseDate, DAYS_AFTER_RELEASE);
  const [firstAtHome] = readUsReleaseDays(details, HOME);

  if (!firstAtHome || readUsReleaseDays(details, [WIDE]).length > 0) {
    return { from, until };
  }

  const lastLimited = readUsReleaseDays(details, [LIMITED]).pop();

  if (!lastLimited) {
    return null;
  }

  const limitedRunEnds = addDays(lastLimited, LIMITED_RUN_DAYS);
  const lastDay = addDays(firstAtHome > limitedRunEnds ? firstAtHome : limitedRunEnds, -1);

  return { from, until: lastDay < until ? lastDay : until };
}
