import { describe, expect, it } from 'vitest';

import { findDayToRead } from '../src/lib/showtimes/check-areas';
import { LookupBudget, TooFewLookupsError } from '../src/lib/showtimes/lookup-budget';
import {
  findAreasNear,
  findRegionsNear,
  type RegionList,
} from '../src/lib/showtimes/nearby-theaters';
import { findZipCoordinates } from '../src/lib/showtimes/zip-codes';

const HOME = findZipCoordinates('72712')!;
const REGIONS = ['64', '65', '72', '74'];
/** A degree of latitude is 69.1 miles. */
const north = (miles: number) => ({ latitude: HOME.latitude + miles / 69.1, longitude: HOME.longitude });

const lists = (theaters: Record<string, RegionList['theaters']> = {}): RegionList[] => REGIONS.map((region) => ({
  readAt: '2026-12-10T06:00:00.000Z',
  region,
  // Far away, so that the source is known to cover the region.
  theaters: theaters[region] ?? [{ ...north(200), zip: `${region}999` }],
}));
const BOTH = lists({ 72: [{ ...north(5), zip: '72712' }], 65: [{ ...north(29), zip: '65616' }] });

describe('the areas around a home ZIP code', () => {
  it('are those with a theater within 30 miles, across region edges too', () => {
    expect(findRegionsNear(HOME)).toEqual(REGIONS);
    expect(findAreasNear(HOME, BOTH)).toEqual(['656', '727']);
    expect(findAreasNear(HOME, lists({ 72: [{ ...north(31), zip: '72801' }] }))).toEqual([]);
  });

  it('are not known while a region is unread or has no theaters at the source', () => {
    expect(findAreasNear(HOME, BOTH.slice(1))).toBeNull();
    expect(findAreasNear(HOME, lists({ 64: [] }))).toBeNull();
  });
});

describe('the rules of a check', () => {
  it('reads Tuesday on Mondays and Saturday on Thursdays', () => {
    // From Monday to Sunday.
    expect([28, 29, 30, 31, 32, 33, 34].map((day) => findDayToRead(new Date(Date.UTC(2026, 11, day, 6)))))
      .toEqual(['2026-12-29', '2026-12-29', '2027-01-02', '2027-01-02', '2027-01-02', '2027-01-02', '2027-01-05']);
  });

  it('allows one lookup while it does not know how many are left', () => {
    const budget = new LookupBudget(40);
    budget.spend();
    expect(() => budget.spend()).toThrow(TooFewLookupsError);

    budget.update(41);
    budget.spend();
    expect(() => budget.spend()).toThrow(TooFewLookupsError);
    expect(budget.used).toBe(2);

    // A plan without a weekly limit doesn't say.
    budget.update(null);
    expect(() => budget.assertRoomFor(500)).not.toThrow();
  });
});
