import { describe, expect, it } from 'vitest';

import { readShowtimesDates } from '../src/lib/showtimes/dates';
import {
  formatShowingTime,
  isCalendarDate,
  isZipCode,
} from '../src/lib/showtimes/shared';
import {
  isTheaterCheckDue,
  mayHaveShowtimes,
  readTheaterStatus,
  simplifyTitle,
  type TheaterCheck,
} from '../src/lib/showtimes/theater-status';

const LIMITED = 2;
const WIDE = 3;
const DIGITAL = 4;
const TV = 6;

/** TMDb movie details with these US releases. */
function details(...releases: [type: number, day: string][]) {
  return {
    release_dates: {
      results: [{
        iso_3166_1: 'US',
        release_dates: releases.map(([type, day]) => ({ release_date: `${day}T00:00:00.000Z`, type })),
      }],
    },
  };
}

describe('where a movie stands with theaters', () => {
  const check: TheaterCheck = {
    checkedAt: '2026-12-28T06:00:00.000Z',
    playingTmdbIds: new Set([1]),
    unmatchedTitles: new Set([simplifyTitle('AMÉLIE!')]),
  };
  const later = new Date('2026-12-31T18:00:00Z');
  const status = (releaseDate: string | null, tmdbId: number, title = 'A Movie', now = later) =>
    readTheaterStatus({ releaseDate, title, tmdbId }, check, now);

  it.each([
    // Ebenezer
    ['with showtimes 47 days after its release', '2026-11-11', 1, 'playing'],
    ['back in theaters after years', '1999-03-31', 1, 'playing'],
    ['on sale before its release', '2027-02-01', 1, 'playing'],
    ['without a date, on sale', null, 1, 'playing'],
    ['out this month without showtimes', '2026-12-04', 2, 'left'],
    ['out the day of the check without showtimes', '2026-12-28', 2, 'left'],
    ['out since the check', '2026-12-30', 2, 'unknown'],
    ['still to come out', '2027-01-01', 2, 'upcoming'],
    ['without a date', null, 2, 'upcoming'],
  ])('for one %s', (_case, releaseDate, tmdbId, expected) => {
    expect(status(releaseDate, tmdbId)).toBe(expected);
  });

  it('is not known to have left when a movie of that title is playing without an id', () => {
    expect(status('2001-04-25', 2, 'Amelie')).toBe('unknown');
  });

  it('is unknown without a check', () => {
    expect(readTheaterStatus({ releaseDate: '1999-03-31', title: 'A', tmdbId: 1 }, null)).toBe('unknown');
  });

  it('stops saying that a movie is playing when checks stop, but not that it has left', () => {
    expect(status('2026-11-11', 1, 'A', new Date('2027-01-05T06:00:00Z'))).toBe('playing');
    expect(status('2026-11-11', 1, 'A', new Date('2027-01-05T06:00:01Z'))).toBe('unknown');
    expect(status('2026-11-11', 2, 'A', new Date('2027-01-06T00:00:00Z'))).toBe('left');
  });

  it('offers showtimes whenever it is playing, and never when it has left or is not out', () => {
    const dates = { from: '2026-12-01', until: '2027-01-31' };
    expect(mayHaveShowtimes({ theaterStatus: 'playing' }, '2026-12-28')).toBe(true);
    for (const theaterStatus of ['left', 'upcoming'] as const) {
      expect(mayHaveShowtimes({ showtimesDates: dates, theaterStatus }, '2026-12-28')).toBe(false);
    }
  });

  it.each([
    [null, '2026-12-30T06:00:00Z', true],
    // 28 December 2026 is a Monday.
    ['2026-12-28T06:00:00Z', '2026-12-30T06:00:00Z', false],
    ['2026-12-28T06:00:00Z', '2026-12-31T06:00:00Z', true],
    ['2026-12-31T06:00:00Z', '2027-01-03T06:00:00Z', false],
    ['2026-12-31T06:00:00Z', '2027-01-04T06:00:00Z', true],
    ['2026-12-28T06:00:00Z', '2027-01-02T06:00:00Z', true],
  ])('is checked again: last %s, now %s: %s', (checkedAt, now, expected) => {
    expect(isTheaterCheckDue(checkedAt ? { ...check, checkedAt } : null, new Date(now))).toBe(expected);
  });
});

describe('the days a movie may have showtimes', () => {
  const usual = { from: '2026-11-04', until: '2027-03-04' };

  it.each([
    ['without US releases', {}, usual],
    ['with only a premiere in the US', details([1, '2026-10-23']), usual],
    ['with releases in another country', {
      release_dates: {
        results: [{
          iso_3166_1: 'FR', release_dates: [{ release_date: '2026-12-04T00:00:00.000Z', type: DIGITAL }],
        }],
      },
    }, usual],
    ['with malformed releases', { release_dates: { results: [null, { iso_3166_1: 'US', release_dates: [7] }] } }, usual],
    ['with a malformed home date', details([DIGITAL, 'soon']), usual],
    ['in a limited run', details([LIMITED, '2026-12-04']), usual],
    ['in a wide run', details([WIDE, '2026-12-04']), usual],
    ['in a wide run and out at home', details([WIDE, '2026-12-04'], [DIGITAL, '2026-12-28']), usual],
    ['in a limited, then a wide run and out at home',
      details([LIMITED, '2026-12-04'], [DIGITAL, '2026-12-18'], [WIDE, '2026-12-25']), usual],
    ['only streaming', details([DIGITAL, '2026-12-04']), null],
    ['only on TV', details([TV, '2026-12-04']), null],
    // Ray Gunn
    ['streaming two weeks after a limited run began',
      details([1, '2026-10-23'], [LIMITED, '2026-12-04'], [DIGITAL, '2026-12-18']),
      { ...usual, until: '2026-12-17' }],
    ['streaming long after a limited run began',
      details([LIMITED, '2026-12-04'], [DIGITAL, '2027-01-15']), { ...usual, until: '2027-01-14' }],
    ['streaming the day a limited run begins',
      details([LIMITED, '2026-12-04'], [DIGITAL, '2026-12-04']), { ...usual, until: '2026-12-17' }],
    ['streaming after the usual time', details([LIMITED, '2026-12-04'], [DIGITAL, '2027-06-01']), usual],
  ])('for one %s', (_case, tmdbDetails, expected) => {
    expect(readShowtimesDates('2026-12-04', tmdbDetails)).toEqual(expected);
  });

  it('are none without a release date', () => {
    expect(readShowtimesDates(null, {})).toBeNull();
  });

  it.each([
    ['2026-11-03', false], ['2026-11-04', true], ['2027-03-04', true], ['2027-03-05', false],
  ])('count on %s: %s', (today, expected) => {
    expect(mayHaveShowtimes({ showtimesDates: usual, theaterStatus: 'unknown' }, today)).toBe(expected);
  });

  it('never count when there are none', () => {
    expect(mayHaveShowtimes({ showtimesDates: null, theaterStatus: 'unknown' }, '2026-12-04')).toBe(false);
    expect(mayHaveShowtimes({ theaterStatus: 'unknown' }, '2026-12-04')).toBe(false);
  });
});

describe('formatShowingTime', () => {
  it('keeps the theater’s own clock', () => {
    expect(formatShowingTime('2026-12-26T19:05', '2026-12-26')).toBe('7:05 PM');
    expect(formatShowingTime('2026-12-26T12:00', '2026-12-26')).toBe('12:00 PM');
  });

  it('adds the date after midnight', () => {
    expect(formatShowingTime('2026-12-27T00:15', '2026-12-26')).toBe('12:15 AM, Dec 27');
  });
});

it('checks ZIP codes and dates', () => {
  expect(['66062', '6606', '66062-1234', 'abcde'].map(isZipCode)).toEqual([true, false, false, false]);
  expect(['2026-12-26', '2026-02-30', '12-26-2026', ''].map(isCalendarDate))
    .toEqual([true, false, false, false]);
});
