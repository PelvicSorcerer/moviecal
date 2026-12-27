import { describe, expect, it } from 'vitest';

import {
  buildCalendarEventUid,
  buildCalendarFeed,
  buildShowingEventUid,
  type CalendarShowing,
  escapeCalendarText,
  foldCalendarLine,
  formatCalendarDate,
  formatCalendarTimestamp,
} from '../src/lib/calendar-feed';
import { TEST_TMDB_IDS, TEST_USER_IDS } from '../src/lib/test-data/catalog';
import type { CalendarWatchlistItem } from '../src/lib/watchlist';
import { buildWatchlistItem as buildBaseWatchlistItem } from './support';

function buildWatchlistItem(
  overrides: Partial<CalendarWatchlistItem> = {},
): CalendarWatchlistItem {
  return {
    ...buildBaseWatchlistItem(),
    watchlistNames: ['My watchlist'],
    ...overrides,
  };
}

describe('calendar feed helpers', () => {
  it('formats all-day calendar dates as YYYYMMDD', () => {
    expect(formatCalendarDate('1999-03-31')).toBe('19990331');
    expect(formatCalendarDate('1999-02-29')).toBeNull();
    expect(formatCalendarDate(null)).toBeNull();
  });

  it('formats UTC timestamps for DTSTAMP fields', () => {
    expect(formatCalendarTimestamp(new Date('2026-06-20T14:05:06.789Z'))).toBe(
      '20260620T140506Z',
    );
  });

  it('builds stable user/movie scoped UIDs', () => {
    expect(buildCalendarEventUid('user-1', 603)).toBe(
      '35c9675c92fcbee5a2b50e3bf7bcc6797211309f5f0513b0f6f8aa66030a959b@moviecal',
    );
    expect(buildCalendarEventUid(TEST_USER_IDS.OWNER, TEST_TMDB_IDS.MATRIX)).toBe(
      buildCalendarEventUid('user-1', 603),
    );
    expect(buildCalendarEventUid('user-2', 603)).not.toBe(
      buildCalendarEventUid('user-1', 603),
    );
  });

  it('escapes special characters for ical text fields', () => {
    expect(escapeCalendarText('Line 1, line 2;\\ok\nNext')).toBe(
      'Line 1\\, line 2\\;\\\\ok\\nNext',
    );
  });

  it('folds long calendar content lines at RFC-compatible widths', () => {
    expect(foldCalendarLine(`SUMMARY:${'A'.repeat(80)}`)).toEqual([
      `SUMMARY:${'A'.repeat(67)}`,
      ` ${'A'.repeat(13)}`,
    ]);
  });
});

describe('buildCalendarFeed', () => {
  it('defaults DTSTAMP to each item added-at time without changing event identity', () => {
    const item = buildWatchlistItem({ addedAt: '2026-06-19T10:20:30.000Z' });
    const feed = buildCalendarFeed({ items: [item], userId: TEST_USER_IDS.OWNER });

    expect(feed).toContain('DTSTAMP:20260619T102030Z');
    expect(feed).toContain(`DTSTART;VALUE=DATE:${formatCalendarDate(item.movie.releaseDate)}`);
    expect(feed).toContain(foldCalendarLine(
      `UID:${buildCalendarEventUid(TEST_USER_IDS.OWNER, item.movie.tmdbId)}`,
    ).join('\r\n'));
    expect(buildCalendarFeed({ items: [item], userId: TEST_USER_IDS.OWNER })).toBe(feed);
  });

  it('generates deterministic ics output for dated watchlist items', () => {
    const generatedAt = new Date('2026-06-20T14:05:06.789Z');
    const feed = buildCalendarFeed({
      generatedAt,
      items: [
        buildWatchlistItem({
          movie: {
            ...buildWatchlistItem().movie,
            overview: 'Dream invasion, commas, and semicolons; included.',
            releaseDate: '2010-07-16',
            title: 'Inception, Part I',
            tmdbId: 27205,
          },
        }),
        buildWatchlistItem({
          id: 'watchlist-item-2',
          movie: {
            ...buildWatchlistItem().movie,
            overview: null,
            releaseDate: '1999-03-31',
            title: 'The Matrix',
            tmdbId: 603,
          },
        }),
      ],
      userId: 'user-1',
    });

    expect(feed).toBe(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//moviecal//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        'BEGIN:VEVENT',
        ...foldCalendarLine(
          'UID:35c9675c92fcbee5a2b50e3bf7bcc6797211309f5f0513b0f6f8aa66030a959b@moviecal',
        ),
        'DTSTAMP:20260620T140506Z',
        'DTSTART;VALUE=DATE:19990331',
        'SUMMARY:The Matrix',
        ...foldCalendarLine(
          'DESCRIPTION:On: My watchlist\\n\\nhttps://www.themoviedb.org/movie/603',
        ),
        'STATUS:CONFIRMED',
        'END:VEVENT',
        'BEGIN:VEVENT',
        ...foldCalendarLine(
          'UID:b6718b4bcde592fbbe8fe72fdbedf9f4554bc97d5224c00efe414a59089c166f@moviecal',
        ),
        'DTSTAMP:20260620T140506Z',
        'DTSTART;VALUE=DATE:20100716',
        'SUMMARY:Inception\\, Part I',
        ...foldCalendarLine(
          'DESCRIPTION:On: My watchlist\\n\\nhttps://www.themoviedb.org/movie/27205\\n\\nDream invasion\\, commas\\, and semicolons\\; included.',
        ),
        'STATUS:CONFIRMED',
        'END:VEVENT',
        'END:VCALENDAR',
        '',
      ].join('\r\n'),
    );
  });

  it('names every list the movie is on, on one escaped line', () => {
    const feed = buildCalendarFeed({
      items: [
        buildWatchlistItem({
          movie: { ...buildWatchlistItem().movie, overview: null },
          watchlistNames: [
            'My watchlist',
            'Friends, family; \\o/',
            'Evil\r\nEND:VEVENT\rX\nY',
          ],
        }),
      ],
      userId: 'user-1',
    });

    expect(feed.replace(/\r\n /g, '').split('\r\n')).toContain(
      'DESCRIPTION:On: My watchlist\\, Friends\\, family\\; \\\\o/\\, Evil END:VEVENT X Y\\n\\nhttps://www.themoviedb.org/movie/603',
    );
    expect(feed.match(/END:VEVENT\r\n/g)?.length).toBe(1);
  });

  it('leaves the list line out when there is no list name', () => {
    const feed = buildCalendarFeed({
      items: [buildWatchlistItem({ watchlistNames: [' '] })],
      userId: 'user-1',
    });

    expect(feed).toContain('DESCRIPTION:https://www.themoviedb.org/movie/603');
  });

  it('folds long property values in generated events', () => {
    const feed = buildCalendarFeed({
      generatedAt: new Date('2026-06-20T14:05:06.789Z'),
      items: [
        buildWatchlistItem({
          movie: {
            ...buildWatchlistItem().movie,
            overview: 'A'.repeat(120),
            title: `Epic ${'B'.repeat(80)}`,
            tmdbId: 700,
          },
        }),
      ],
      userId: 'user-1',
    });

    const lines = feed.split('\r\n').filter(Boolean);

    expect(
      lines.every((line) => Buffer.byteLength(line, 'utf8') <= 75),
    ).toBe(true);
    expect(feed).toContain(
      foldCalendarLine(`SUMMARY:${escapeCalendarText(`Epic ${'B'.repeat(80)}`)}`).join(
        '\r\n',
      ),
    );
    expect(feed).toContain(
      foldCalendarLine(
        `DESCRIPTION:${escapeCalendarText(`On: My watchlist\n\nhttps://www.themoviedb.org/movie/700\n\n${'A'.repeat(120)}`)}`,
      ).join('\r\n'),
    );
  });

  it('skips duplicate tmdb ids when defensive feed dedupe receives repeated items', () => {
    const feed = buildCalendarFeed({
      generatedAt: new Date('2026-06-20T14:05:06.789Z'),
      items: [
        buildWatchlistItem(),
        buildWatchlistItem({
          id: 'watchlist-item-duplicate',
          movie: {
            ...buildWatchlistItem().movie,
            title: 'Duplicate Matrix',
          },
        }),
      ],
      userId: 'user-1',
    });

    expect(feed.match(/BEGIN:VEVENT/g)?.length).toBe(1);
    expect(feed).toContain('SUMMARY:The Matrix');
    expect(feed).not.toContain('Duplicate Matrix');
  });

  it('skips movies with missing or invalid release dates', () => {
    const feed = buildCalendarFeed({
      generatedAt: new Date('2026-06-20T14:05:06.789Z'),
      items: [
        buildWatchlistItem({
          movie: {
            ...buildWatchlistItem().movie,
            releaseDate: null,
          },
        }),
        buildWatchlistItem({
          id: 'watchlist-item-2',
          movie: {
            ...buildWatchlistItem().movie,
            releaseDate: '2026-02-30',
            tmdbId: 604,
          },
        }),
      ],
      userId: 'user-1',
    });

    expect(feed).not.toContain('BEGIN:VEVENT');
    expect(feed).toContain('BEGIN:VCALENDAR');
    expect(feed).toContain('END:VCALENDAR');
  });
});

describe('showings in the calendar feed', () => {
  const showing: CalendarShowing = {
    city: 'Memphis',
    format: 'IMAX',
    link: 'https://tickets.example/1',
    planCreatedAt: '2027-01-01T10:00:00.123456+00:00',
    planId: 'plan-1',
    runtimeMinutes: 136,
    source: 'amc',
    startsAt: '2027-01-08T19:00',
    theaterName: 'Malco Paradiso',
    timeZone: 'America/Chicago',
    title: 'Dune; Part One, Again',
  };
  const now = new Date('2027-01-02T00:00:00Z');
  const linesOf = (...showings: CalendarShowing[]) =>
    buildCalendarFeed({ items: [], now, showings, userId: 'user-1' })
      .replace(/\r\n /g, '').split('\r\n').slice(5, -2);

  it('writes a timed event with the theater, format and link', () => {
    expect(linesOf(showing)).toEqual([
      'BEGIN:VEVENT',
      `UID:${buildShowingEventUid('user-1', 'plan-1')}`,
      'DTSTAMP:20270101T100000Z',
      'DTSTART:20270109T010000Z',
      'DTEND:20270109T031600Z',
      'SUMMARY:Dune\\; Part One\\, Again',
      'LOCATION:Malco Paradiso\\, Memphis',
      'DESCRIPTION:IMAX\\n\\nTickets: https://tickets.example/1',
      'STATUS:CONFIRMED',
      'END:VEVENT',
    ]);
  });

  it('takes two and a half hours for an unknown running time, and leaves out what is missing', () => {
    const lines = linesOf({
      ...showing, city: null, format: null, link: null, runtimeMinutes: null, source: null,
    });
    expect(lines).toContain('DTEND:20270109T033000Z');
    expect(lines).toContain('LOCATION:Malco Paradiso');
    expect(lines.join()).not.toContain('DESCRIPTION');
  });

  it('credits a source that asks for it', () => {
    expect(linesOf({ ...showing, source: 'api-cinema' })).toContain(
      'DESCRIPTION:IMAX\\n\\nTickets: https://tickets.example/1\\n\\nShowtimes from API Cinéma: https://api-cinema.com',
    );
  });

  it('keeps what a person typed on its own line', () => {
    const lines = linesOf({ ...showing, theaterName: 'The\rEND:VEVENT\u0007 Drive-In' });
    expect(lines).toContain('LOCATION:The END:VEVENT Drive-In\\, Memphis');
    expect(lines).toHaveLength(10);
  });

  it('gives each person and plan an id of its own that doesn’t depend on the time', () => {
    const uid = (lines: string[]) => lines[1];
    expect(uid(linesOf({ ...showing, startsAt: '2027-01-09T12:00' }))).toBe(uid(linesOf(showing)));
    expect(new Set([
      buildShowingEventUid('user-1', 'plan-1'),
      buildShowingEventUid('user-1', 'plan-2'),
      buildShowingEventUid('user-2', 'plan-1'),
      buildCalendarEventUid('user-1', 603),
    ]).size).toBe(4);
  });

  it('keeps past showings for 30 days, and sorts by the moment they start', () => {
    const at = (startsAt: string, timeZone = 'UTC') => ({ ...showing, planId: startsAt, startsAt, timeZone });
    expect(linesOf(
      at('2027-01-08T19:00', 'America/New_York'),
      at('2027-01-08T18:30', 'America/Chicago'),
      at('2027-01-08T23:00'),
      at('2026-12-03T00:00'),
      at('2026-12-02T23:59'),
    ).filter((line) => line.startsWith('DTSTART'))).toEqual([
      'DTSTART:20261203T000000Z',
      'DTSTART:20270108T230000Z',
      'DTSTART:20270109T000000Z',
      'DTSTART:20270109T003000Z',
    ]);
  });
});
