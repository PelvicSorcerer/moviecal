import { describe, expect, it } from 'vitest';

import { isPast, isPlanOver, localNow, readNewTimes } from '../src/lib/friends/plan-times';

const CHICAGO = 'America/Chicago';
const at = (startsAt: string, timeZone = CHICAGO, id = startsAt) => ({ id, startsAt, timeZone });
const typed = { startsAt: '2027-01-08T19:00', theaterName: 'Malco  Grill ' };
const showing = { date: '2027-01-08', id: 'amc-1', source: 'amc', zip: '38103' };

describe('a time on the theater’s clock', () => {
  it('reads the clock in its zone, in winter and in summer', () => {
    expect(localNow(CHICAGO, new Date('2027-01-08T05:59:00Z'))).toBe('2027-01-07T23:59');
    expect(localNow(CHICAGO, new Date('2027-01-08T06:00:00Z'))).toBe('2027-01-08T00:00');
    expect(localNow(CHICAGO, new Date('2027-07-08T05:00:00Z'))).toBe('2027-07-08T00:00');
    // A name only Postgres knows must not make a plan unreadable.
    expect(localNow('posixrules', new Date('2027-01-08T05:59:00Z'))).toBe('2027-01-08T05:59');
  });

  it('is past from the minute it starts, also when clocks change', () => {
    const now = (value: string) => new Date(value);
    expect(isPast(at('2027-01-08T00:15'), now('2027-01-08T06:14:59Z'))).toBe(false);
    expect(isPast(at('2027-01-08T00:15'), now('2027-01-08T06:15:00Z'))).toBe(true);
    // Clocks go from 02:00 to 03:00 on March 14, and back from 02:00 to 01:00 on November 7.
    expect(isPast(at('2027-03-14T03:10'), now('2027-03-14T07:59:00Z'))).toBe(false);
    expect(isPast(at('2027-03-14T03:10'), now('2027-03-14T08:10:00Z'))).toBe(true);
    expect(isPast(at('2027-11-07T19:00'), now('2027-11-08T00:59:00Z'))).toBe(false);
    expect(isPast(at('2027-11-07T19:00'), now('2027-11-08T01:00:00Z'))).toBe(true);
    expect(isPast(at('2027-01-08T19:00', 'America/New_York'), now('2027-01-09T00:30:00Z'))).toBe(true);
    expect(isPast(at('2027-01-08T19:00'), now('2027-01-09T00:30:00Z'))).toBe(false);
  });
});

describe('when a plan is over', () => {
  const times = [at('2027-01-08T19:00'), at('2027-01-10T00:30')];
  const over = (pickedTimeId: string | null, now: string) =>
    isPlanOver({ pickedTimeId, times }, new Date(now));

  it('is the day after its last time while none is picked', () => {
    expect(over(null, '2027-01-11T05:59:00Z')).toBe(false);
    expect(over(null, '2027-01-11T06:00:00Z')).toBe(true);
  });

  it('is the day after the picked time, whatever else it offers', () => {
    expect(over('2027-01-08T19:00', '2027-01-09T05:59:00Z')).toBe(false);
    expect(over('2027-01-08T19:00', '2027-01-09T06:00:00Z')).toBe(true);
    expect(over('2027-01-10T00:30', '2027-01-10T20:00:00Z')).toBe(false);
  });
});

describe('the times in a request', () => {
  it('tidies what was typed and keeps the time as it is', () => {
    expect(readNewTimes([{ ...typed, city: ' Memphis ', format: '' }], CHICAGO)).toEqual([{
      city: 'Memphis', format: null, showing: null, startsAt: '2027-01-08T19:00',
      theaterName: 'Malco Grill', timeZone: CHICAGO,
    }]);
  });

  it.each([
    undefined, 7, '', '2027-02-30T19:00', '2027-01-08T24:00', '2027-01-08 19:00',
    '2027-01-08T19:00Z', '2027-01-08T19:00-06:00', '1999-01-08T19:00',
  ])('refuses the start %j', (startsAt) => {
    expect(() => readNewTimes([{ ...typed, startsAt }], CHICAGO)).toThrow('valid date and time');
  });

  it.each([undefined, 7, '', 'Mars/Base', '+05:00', '-0600'])('refuses the zone %j', (zone) => {
    expect(() => readNewTimes([typed], zone)).toThrow('time zone');
  });

  it.each([
    { theaterName: undefined }, { theaterName: '  ' }, { theaterName: 'x'.repeat(121) },
    { theaterName: 'a\u0000b' }, { format: 'x'.repeat(81) }, { city: 7 },
    { showing: {} }, { showing: 'amc-1' }, { showing: { ...showing, zip: '3810' } },
    { showing: { ...showing, date: '2027-02-30' } },
  ])('refuses %j', (change) => {
    expect(() => readNewTimes([{ ...typed, ...change }], CHICAGO)).toThrow();
  });

  it('refuses no times, too many, and anything else', () => {
    for (const times of [undefined, {}, [], [null], Array(51).fill(typed)]) {
      expect(() => readNewTimes(times, CHICAGO)).toThrow();
    }
  });

  it('cuts a source’s long words instead', () => {
    const [time] = readNewTimes([{
      ...typed, format: 'x'.repeat(200), showing, theaterName: 'y'.repeat(200),
    }], CHICAGO);

    expect([time.format!.length, time.theaterName.length]).toEqual([80, 120]);
  });
});
