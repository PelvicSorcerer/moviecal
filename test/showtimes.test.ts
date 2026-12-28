import { describe, expect, it } from 'vitest';

import { readShowtimesDates } from '../src/lib/showtimes/dates';
import {
  formatShowingTime,
  isCalendarDate,
  isZipCode,
  mayHaveShowtimes,
} from '../src/lib/showtimes/shared';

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
    expect(mayHaveShowtimes({ showtimesDates: usual }, today)).toBe(expected);
  });

  it('never count when there are none', () => {
    expect(mayHaveShowtimes({ showtimesDates: null }, '2026-12-04')).toBe(false);
    expect(mayHaveShowtimes({}, '2026-12-04')).toBe(false);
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
