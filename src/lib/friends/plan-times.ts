import { lookUpShowtimes } from '../showtimes/lookup';
import { isCalendarDate, isZipCode } from '../showtimes/shared';
import { FriendsError, normalizeName } from '.';
import type { ConfirmedPlanTime, NewPlanTime, StoredPlan } from './plan-types';

const MAX_TIMES = 50;
const THEATER_LENGTH = 120;
const DETAIL_LENGTH = 80;
const LINK_LENGTH = 2_000;
const AUDITORIUM_LENGTH = 40;
/** Different days and ZIP codes looked up for one request. Other times go without links. */
const MAX_SEARCHES = 14;

const invalid = (message: string) => new FriendsError('invalid_input', message);

/** The time now on the clocks of a time zone, as YYYY-MM-DDTHH:mm. */
export function localNow(timeZone: string, now = new Date()): string {
  const clock = (zone: string) =>
    now.toLocaleString('sv-SE', { timeZone: zone }).replace(' ', 'T').slice(0, 16);

  try {
    return clock(timeZone);
  } catch {
    // Postgres knows a few names that this runtime doesn't.
    return clock('UTC');
  }
}

/**
 * Compares two readings of the theater's clock, so the time is never converted
 * and stays the one that was shown, also around midnight and when clocks change.
 */
export function isPast(time: { startsAt: string; timeZone: string }, now?: Date): boolean {
  return time.startsAt <= localNow(time.timeZone, now);
}

/** From the day after the picked time, or after the last time if none was picked. */
export function isPlanOver(
  { pickedTimeId, times }: Pick<StoredPlan, 'pickedTimeId'> & {
    times: Array<{ id: string; startsAt: string; timeZone: string }>;
  },
  now?: Date,
): boolean {
  return times
    .filter(({ id }) => pickedTimeId === null || id === pickedTimeId)
    .every(({ startsAt, timeZone }) =>
      startsAt.slice(0, 10) < localNow(timeZone, now).slice(0, 10));
}

/**
 * The zone of the person's phone. Showtimes sources give the theater's clock
 * without a zone, so this is taken to be the theater's zone. It is wrong for a
 * theater across a zone line: the time shown is still right, but when it counts as
 * past, and its moment in a calendar, are off by the difference.
 */
function readTimeZone(value: unknown): string {
  try {
    if (typeof value === 'string' && /^[A-Za-z]/.test(value)) {
      new Intl.DateTimeFormat('en-US', { timeZone: value });

      return value;
    }
  } catch {
    // Not a zone.
  }

  throw invalid('A valid time zone is required.');
}

function readStartsAt(value: unknown): string {
  if (
    typeof value !== 'string'
    || !/^20\d{2}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(value)
    || !isCalendarDate(value.slice(0, 10))
  ) {
    throw invalid('Each time needs a valid date and time.');
  }

  return value;
}

function readShowing(value: unknown): NewPlanTime['showing'] {
  if (value === undefined || value === null) {
    return null;
  }

  const { date, id, source, zip } = value as Record<string, unknown>;

  if (
    typeof id !== 'string' || typeof source !== 'string'
    || typeof zip !== 'string' || !isZipCode(zip)
    || typeof date !== 'string' || !isCalendarDate(date)
  ) {
    throw invalid('A showing needs its source, id, ZIP code and date.');
  }

  return { date, id, source, zip };
}

const cut = (value: unknown, length: number) =>
  (typeof value === 'string' ? [...value.trim()].slice(0, length).join('') : value);

/**
 * Checks the times in a request. What a person typed is refused when too long; a
 * showing's words are a source's, not theirs, so those are cut.
 */
export function readNewTimes(times: unknown, timeZone: unknown): NewPlanTime[] {
  if (!Array.isArray(times) || times.length < 1 || times.length > MAX_TIMES) {
    throw invalid(`Give 1 to ${MAX_TIMES} times.`);
  }

  const zone = readTimeZone(timeZone);

  return times.map((value: unknown) => {
    const time = (value ?? {}) as Record<string, unknown>;
    const showing = readShowing(time.showing);
    const text = (field: unknown, what: string, length: number) =>
      normalizeName(showing ? cut(field, length) : field, what, length);
    const optional = (field: unknown, what: string) => (
      field === undefined || field === null || field === '' ? null : text(field, what, DETAIL_LENGTH)
    );

    return {
      city: optional(time.city, 'The city'),
      format: optional(time.format, 'The format'),
      showing,
      startsAt: readStartsAt(time.startsAt),
      theaterName: text(time.theaterName, 'The theater’s name', THEATER_LENGTH),
      timeZone: zone,
    };
  });
}

/**
 * Finds each chosen showing in the server's own lookup, normally still cached from
 * when the person saw it, and takes everything from there. A showing it can't find
 * keeps what the request said, without links or a source. It never fails, so a
 * plan works with the weekly limit used up and with no source set up.
 */
export async function confirmTimes(
  tmdbId: number,
  times: NewPlanTime[],
): Promise<ConfirmedPlanTime[]> {
  const searches = new Map<string, ReturnType<typeof lookUpShowtimes>>();

  for (const { showing } of times) {
    const key = showing && `${showing.zip} ${showing.date}`;

    if (key && !searches.has(key) && searches.size < MAX_SEARCHES) {
      searches.set(key, lookUpShowtimes({ date: showing.date, tmdbId, zip: showing.zip }));
    }
  }

  return Promise.all(times.map(async ({ showing, ...time }) => {
    const found = showing && await searches.get(`${showing.zip} ${showing.date}`);

    if (!found || 'error' in found) {
      return { ...time, links: null };
    }

    for (const { nearestFarther, source, theaters } of found.sources) {
      for (const theater of nearestFarther ? [...theaters, nearestFarther] : theaters) {
        const match = source === showing.source
          && theater.showings.find(({ id }) => id === showing.id);

        if (match) {
          return {
            city: cutOrNull(theater.city),
            format: cutOrNull(match.format),
            links: {
              auditorium: auditoriumOrNull(match.auditorium),
              bookingUrl: linkOrNull(match.bookingUrl),
              source,
              ticketsUrl: linkOrNull(theater.ticketsUrl),
            },
            startsAt: match.startsAt,
            theaterName: cut(theater.name, THEATER_LENGTH) as string,
            timeZone: time.timeZone,
          };
        }
      }
    }

    return { ...time, links: null };
  }));
}

const cutOrNull = (value: string | null) => cut(value, DETAIL_LENGTH) as string || null;

/** Never cut, because part of a name could be another auditorium's. */
const auditoriumOrNull = (value: string | null) =>
  (value && [...value].length <= AUDITORIUM_LENGTH ? value : null);

/** What the database accepts as a link. */
const linkOrNull = (value: string | null | undefined) =>
  (value?.startsWith('https://') && value.length <= LINK_LENGTH ? value : null);
