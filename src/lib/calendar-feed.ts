import { createHash } from 'node:crypto';

import { SHOWTIMES_CREDITS, type ShowtimesSourceId } from './showtimes/shared';
import { zonedTimeToDate } from './time-zones';
import type { CalendarWatchlistItem } from './watchlist';

const CALENDAR_LINE_ENDING = '\r\n';
const CALENDAR_PROD_ID = '-//moviecal//EN';
const MINUTE_MS = 60 * 1000;
const DEFAULT_SHOWING_MINUTES = 150;
const DAYS_PAST_SHOWINGS_STAY = 30;

export type CalendarFeedEvent = {
  dtstart: string;
  dtstamp: string;
  uid: string;
  summary: string;
  description: string;
};

/** The picked time of a movie plan that the feed's owner is going to. */
export type CalendarShowing = {
  city: string | null;
  format: string | null;
  /** From the server's own showtimes lookup, never from a person. */
  link: string | null;
  planCreatedAt: string;
  planId: string;
  runtimeMinutes: number | null;
  /** The showtimes source, for the credit. Null when typed in. */
  source: string | null;
  /** The theater's own clock, as YYYY-MM-DDTHH:mm with no offset. */
  startsAt: string;
  theaterName: string;
  timeZone: string;
  title: string;
};

type BuildCalendarFeedOptions = {
  generatedAt?: Date;
  items: CalendarWatchlistItem[];
  /** Decides which showings are too long ago. */
  now?: Date;
  showings?: CalendarShowing[];
  userId: string;
};

function dedupeWatchlistItemsByTmdbId(
  items: CalendarWatchlistItem[],
): CalendarWatchlistItem[] {
  const winnersByTmdbId = new Map<number, CalendarWatchlistItem>();

  for (const item of items) {
    if (!winnersByTmdbId.has(item.movie.tmdbId)) {
      winnersByTmdbId.set(item.movie.tmdbId, item);
    }
  }

  return [...winnersByTmdbId.values()];
}

export function buildCalendarFeed({
  generatedAt,
  items,
  now = new Date(),
  showings = [],
  userId,
}: BuildCalendarFeedOptions): string {
  const events = dedupeWatchlistItemsByTmdbId(items)
    .flatMap((item) => {
      const dtstart = formatCalendarDate(item.movie.releaseDate);

      if (!dtstart) {
        return [];
      }

      return [
        buildCalendarFeedEvent({
          dtstamp: formatCalendarTimestamp(generatedAt ?? new Date(item.addedAt)),
          dtstart,
          item,
          userId,
        }),
      ];
    })
    .sort(compareCalendarFeedEvents);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${CALENDAR_PROD_ID}`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...events.flatMap((event) => serializeCalendarEvent(event)),
    ...serializeShowings(showings, userId, now),
    'END:VCALENDAR',
  ];

  return `${lines.join(CALENDAR_LINE_ENDING)}${CALENDAR_LINE_ENDING}`;
}

export function buildCalendarEventUid(userId: string, tmdbId: number): string {
  const digest = createHash('sha256')
    .update(`${userId}:${tmdbId}`)
    .digest('hex');

  return `${digest}@moviecal`;
}

/** Not from the time, so that picking another one moves the event. */
export function buildShowingEventUid(userId: string, planId: string): string {
  const digest = createHash('sha256')
    .update(`${userId}:plan:${planId}`)
    .digest('hex');

  return `${digest}@moviecal`;
}

export function formatCalendarDate(releaseDate: string | null): string | null {
  if (!releaseDate) {
    return null;
  }

  const match = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/.exec(
    releaseDate,
  );

  if (!match?.groups) {
    return null;
  }

  const year = Number(match.groups.year);
  const month = Number(match.groups.month);
  const day = Number(match.groups.day);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return `${match.groups.year}${match.groups.month}${match.groups.day}`;
}

export function formatCalendarTimestamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

export function escapeCalendarText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n/g, '\\n')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

export function foldCalendarLine(line: string): string[] {
  if (Buffer.byteLength(line, 'utf8') <= 75) {
    return [line];
  }

  const segments: string[] = [];
  let currentSegment = '';
  let currentLimit = 75;

  for (const character of Array.from(line)) {
    const nextSegment = currentSegment + character;

    if (Buffer.byteLength(nextSegment, 'utf8') > currentLimit) {
      segments.push(currentSegment);
      currentSegment = character;
      currentLimit = 74;
      continue;
    }

    currentSegment = nextSegment;
  }

  if (currentSegment) {
    segments.push(currentSegment);
  }

  return segments.map((segment, index) =>
    index === 0 ? segment : ` ${segment}`,
  );
}

function buildCalendarFeedEvent({
  dtstamp,
  dtstart,
  item,
  userId,
}: {
  dtstamp: string;
  dtstart: string;
  item: CalendarWatchlistItem;
  userId: string;
}): CalendarFeedEvent {
  const tmdbUrl = `https://www.themoviedb.org/movie/${item.movie.tmdbId}`;
  const descriptionParts = [tmdbUrl];
  // Other members choose shared list names, so keep each one on a single line.
  const listNames = item.watchlistNames
    .map((name) => name.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (listNames.length > 0) {
    descriptionParts.unshift(`On: ${listNames.join(', ')}`);
  }

  if (item.movie.overview) {
    descriptionParts.push(item.movie.overview);
  }

  return {
    description: descriptionParts.join('\n\n'),
    dtstamp,
    dtstart,
    summary: item.movie.title,
    uid: buildCalendarEventUid(userId, item.movie.tmdbId),
  };
}

function compareCalendarFeedEvents(
  left: CalendarFeedEvent,
  right: CalendarFeedEvent,
): number {
  return (
    left.dtstart.localeCompare(right.dtstart) ||
    left.summary.localeCompare(right.summary) ||
    left.uid.localeCompare(right.uid)
  );
}

function serializeCalendarEvent(event: CalendarFeedEvent): string[] {
  return [
    'BEGIN:VEVENT',
    `UID:${event.uid}`,
    `DTSTAMP:${event.dtstamp}`,
    `DTSTART;VALUE=DATE:${event.dtstart}`,
    `SUMMARY:${escapeCalendarText(event.summary)}`,
    `DESCRIPTION:${escapeCalendarText(event.description)}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
  ].flatMap((line) => foldCalendarLine(line));
}

/** People type these, so nothing in them may end up as more than text on one line. */
function toSingleLine(value: string): string {
  return value.replace(/[\s\p{Cc}]+/gu, ' ').trim();
}

/**
 * Timed events, soonest first. Each time is written in UTC, which every calendar
 * app reads the same way, so no time zone definitions are needed. Anyone with the
 * calendar link can read this, so it names nobody.
 */
function serializeShowings(showings: CalendarShowing[], userId: string, now: Date): string[] {
  const oldest = now.getTime() - DAYS_PAST_SHOWINGS_STAY * 24 * 60 * MINUTE_MS;

  return showings
    .map((showing) => ({
      showing,
      start: zonedTimeToDate(showing.startsAt, showing.timeZone),
      uid: buildShowingEventUid(userId, showing.planId),
    }))
    .filter(({ start }) => start.getTime() >= oldest)
    .sort((left, right) => (
      left.start.getTime() - right.start.getTime() || left.uid.localeCompare(right.uid)
    ))
    .flatMap(({ showing, start, uid }) => {
      const minutes = showing.runtimeMinutes ?? DEFAULT_SHOWING_MINUTES;
      const credit = SHOWTIMES_CREDITS[showing.source as ShowtimesSourceId];
      const location = [showing.theaterName, showing.city ?? ''].map(toSingleLine);
      const description = [
        toSingleLine(showing.format ?? ''),
        showing.link && `Tickets: ${showing.link}`,
        credit && `Showtimes from ${credit.name}: ${credit.url}`,
      ].filter(Boolean).join('\n\n');

      return [
        'BEGIN:VEVENT',
        `UID:${uid}`,
        `DTSTAMP:${formatCalendarTimestamp(new Date(showing.planCreatedAt))}`,
        `DTSTART:${formatCalendarTimestamp(start)}`,
        `DTEND:${formatCalendarTimestamp(new Date(start.getTime() + minutes * MINUTE_MS))}`,
        `SUMMARY:${escapeCalendarText(showing.title)}`,
        `LOCATION:${escapeCalendarText(location.filter(Boolean).join(', '))}`,
        ...(description ? [`DESCRIPTION:${escapeCalendarText(description)}`] : []),
        'STATUS:CONFIRMED',
        'END:VEVENT',
      ];
    })
    .flatMap((line) => foldCalendarLine(line));
}
