import { describe, expect, it } from 'vitest';

import { zonedTimeToDate } from '../src/lib/time-zones';

describe('zonedTimeToDate', () => {
  it.each([
    ['winter', '2027-01-08T19:00', 'America/Chicago', '2027-01-09T01:00'],
    ['summer', '2027-07-08T19:00', 'America/Chicago', '2027-07-09T00:00'],
    ['just after midnight', '2027-07-09T00:15', 'America/Chicago', '2027-07-09T05:15'],
    ['midnight', '2027-01-09T00:00', 'America/Chicago', '2027-01-09T06:00'],
    ['the hour before clocks go forward', '2027-03-14T01:59', 'America/Chicago', '2027-03-14T07:59'],
    ['a time that clocks skip', '2027-03-14T02:30', 'America/Chicago', '2027-03-14T08:30'],
    ['the evening clocks went forward', '2027-03-14T19:00', 'America/Chicago', '2027-03-15T00:00'],
    ['the evening before clocks go forward', '2027-03-13T19:00', 'America/Chicago', '2027-03-14T01:00'],
    ['the first of a time shown twice', '2027-11-07T01:30', 'America/Chicago', '2027-11-07T06:30'],
    ['the hour after clocks go back', '2027-11-07T02:00', 'America/Chicago', '2027-11-07T08:00'],
    ['the evening clocks went back', '2027-11-07T19:00', 'America/Chicago', '2027-11-08T01:00'],
    ['a zone that never changes', '2027-07-08T19:00', 'America/Phoenix', '2027-07-09T02:00'],
    ['a zone east of UTC', '2027-07-08T00:30', 'Asia/Kolkata', '2027-07-07T19:00'],
    ['a zone this runtime doesn’t know', '2027-07-08T19:00', 'Factory', '2027-07-08T19:00'],
  ])('%s', (_name, localTime, timeZone, expected) => {
    expect(zonedTimeToDate(localTime, timeZone).toISOString()).toBe(`${expected}:00.000Z`);
  });
});
