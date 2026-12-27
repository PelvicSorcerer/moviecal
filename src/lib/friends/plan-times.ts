import { isCalendarDate } from '../showtimes/shared';
import { FriendsError, normalizeName } from '.';
import type { NewPlanTime, StoredPlan } from './plan-types';

const MAX_TIMES = 50;
const THEATER_LENGTH = 120;
const DETAIL_LENGTH = 80;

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

/** Checks and tidies the times in a request. */
export function readNewTimes(times: unknown, timeZone: unknown): NewPlanTime[] {
  if (!Array.isArray(times) || times.length < 1 || times.length > MAX_TIMES) {
    throw invalid(`Give 1 to ${MAX_TIMES} times.`);
  }

  const zone = readTimeZone(timeZone);

  return times.map((value: unknown) => {
    const time = (value ?? {}) as Record<string, unknown>;
    const optional = (field: unknown, what: string) => (
      field === undefined || field === null || field === '' ? null : normalizeName(field, what, DETAIL_LENGTH)
    );

    return {
      city: optional(time.city, 'The city'),
      format: optional(time.format, 'The format'),
      startsAt: readStartsAt(time.startsAt),
      theaterName: normalizeName(time.theaterName, 'The theater’s name', THEATER_LENGTH),
      timeZone: zone,
    };
  });
}
