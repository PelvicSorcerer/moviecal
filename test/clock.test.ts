import { describe, expect, it } from 'vitest';

import { findMoment } from '../src/lib/showtimes/clock';

const moment = (time: string, zone: string) => {
  const found = findMoment(time, zone);

  return found === null ? null : new Date(found).toISOString();
};

describe('findMoment', () => {
  it('reads the same time in each zone as its own moment', () => {
    expect(moment('2026-12-31T19:00', 'America/Chicago')).toBe('2027-01-01T01:00:00.000Z');
    expect(moment('2026-12-31T19:00', 'America/New_York')).toBe('2027-01-01T00:00:00.000Z');
    expect(moment('2026-07-01T19:00', 'America/Phoenix')).toBe('2026-07-02T02:00:00.000Z');
  });

  it('follows daylight saving on both sides of a change', () => {
    expect(moment('2027-03-13T23:30', 'America/Chicago')).toBe('2027-03-14T05:30:00.000Z');
    expect(moment('2027-03-14T19:00', 'America/Chicago')).toBe('2027-03-15T00:00:00.000Z');
    expect(moment('2027-11-07T00:30', 'America/Chicago')).toBe('2027-11-07T05:30:00.000Z');
    expect(moment('2027-11-07T19:00', 'America/Chicago')).toBe('2027-11-08T01:00:00.000Z');
  });

  it('takes the first of a time the clock shows twice, and none for one it skips', () => {
    expect(moment('2027-11-07T01:30', 'America/Chicago')).toBe('2027-11-07T06:30:00.000Z');
    expect(moment('2027-03-14T02:30', 'America/Chicago')).toBeNull();
  });

  it('gives nothing for a zone or time that does not exist', () => {
    expect(moment('2026-12-31T19:00', 'America/Bentonville')).toBeNull();
    expect(moment('2026-12-31T29:00', 'America/Chicago')).toBeNull();
  });
});
