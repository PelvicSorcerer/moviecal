import { describe, expect, it } from 'vitest';

import {
  formatShowingTime,
  isCalendarDate,
  isZipCode,
  mayBeInTheaters,
} from '../src/lib/showtimes/shared';

describe('mayBeInTheaters', () => {
  it.each([
    ['2026-12-24', true],
    ['2026-09-25', true],
    ['2026-09-24', false],
    ['2027-01-23', true],
    ['2027-01-24', false],
    [null, false],
  ])('for a movie released on %s is %s', (releaseDate, expected) => {
    expect(mayBeInTheaters(releaseDate, '2026-12-24')).toBe(expected);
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
