import { describe, expect, it } from 'vitest';

import { findDayToRead } from '../src/lib/showtimes/check-areas';
import { LookupBudget, TooFewLookupsError } from '../src/lib/showtimes/lookup-budget';
import { hasLeftNearHome, readNearHome, readTheaterStanding } from '../src/lib/showtimes/near-home';
import {
  findAreasNear,
  findNearbyTheaters,
  findRegionsNear,
  type AreaCheck,
  type RegionList,
} from '../src/lib/showtimes/nearby-theaters';
import { findZipCoordinates } from '../src/lib/showtimes/zip-codes';

const HOME = findZipCoordinates('72712')!;
const REGIONS = ['64', '65', '72', '74'];
/** A degree of latitude is 69.1 miles. */
const north = (miles: number) => ({ latitude: HOME.latitude + miles / 69.1, longitude: HOME.longitude });
const NOW = new Date('2026-12-31T12:00:00Z');

const lists = (theaters: Record<string, RegionList['theaters']> = {}): RegionList[] => REGIONS.map((region) => ({
  readAt: '2026-12-10T06:00:00.000Z',
  region,
  // Far away, so that the source is known to cover the region.
  theaters: theaters[region] ?? [{ ...north(200), zip: `${region}999` }],
}));
const check = (area: string, miles: number, extra: Partial<AreaCheck> = {}, tmdbIds = [1], titles: string[] = []): AreaCheck => ({
  area,
  checkedAt: '2026-12-31T06:00:00.000Z',
  showingsOn: '2027-01-02',
  theaters: [{ ...north(miles), tmdb_ids: tmdbIds, unmatched_titles: titles }],
  ...extra,
});
const BOTH = lists({ 72: [{ ...north(5), zip: '72712' }], 65: [{ ...north(29), zip: '65616' }] });
const movie = { releaseDate: '2026-12-25', theaterStatus: 'playing' as const, title: 'Other', tmdbId: 2 };

const answer = (areas: AreaCheck[], asked: Partial<Parameters<typeof readNearHome>[0]> = {}, regions = BOTH) =>
  readNearHome({ ...movie, ...asked }, findNearbyTheaters(HOME, { areas, regions }, NOW));
const NO = { checkedOn: '2026-12-31', status: 'no' };
const UNKNOWN = { checkedOn: null, status: 'unknown' };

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

describe('whether a movie plays near home', () => {
  const near = check('727', 5);

  it('is yes for a theater 29 miles away in another area, and not for one 31 miles away', () => {
    expect(answer([near, check('656', 29, {}, [2])])).toEqual({ checkedOn: '2026-12-31', status: 'yes' });
    expect(answer([near, check('656', 31, {}, [2])])).toEqual(NO);
  });

  it('is yes even when another area has no check, or the movie is not out', () => {
    expect(answer([check('727', 5, {}, [2])], { releaseDate: null })).toEqual({ checkedOn: '2026-12-31', status: 'yes' });
  });

  it('is no with the day of the oldest check it rests on', () => {
    expect(answer([near, check('656', 29, { checkedAt: '2026-12-28T06:00:00.000Z' })]))
      .toEqual({ checkedOn: '2026-12-28', status: 'no' });
  });

  it('is no while at least half of the theaters nearby have showings, and not known with fewer', () => {
    const withSilent = (silent: number) => lists({
      72: [{ ...north(5), zip: '72712' }, ...Array.from({ length: silent }, () => ({ ...north(8), zip: '72756' }))],
    });

    expect(answer([near], {}, withSilent(1))).toEqual(NO);
    expect(answer([near], {}, withSilent(2))).toEqual(UNKNOWN);
    // One that has the movie is enough for a yes.
    expect(answer([check('727', 5, {}, [2])], {}, withSilent(2))).toEqual({ checkedOn: '2026-12-31', status: 'yes' });
    // Every theater nearby is missing from the check.
    expect(answer([check('727', 5, { theaters: [] })], {}, withSilent(0))).toEqual(UNKNOWN);
  });

  it('is no with no theater nearby at all', () => {
    // Out after the lists of theaters were read, so they can't tell.
    expect(answer([], {}, lists())).toEqual(UNKNOWN);
    expect(answer([], { releaseDate: '2026-12-01' }, lists())).toEqual({ checkedOn: '2026-12-10', status: 'no' });
  });

  it.each<[string, AreaCheck[], Partial<Parameters<typeof readNearHome>[0]>]>([
    ['is not out by the day that was read', [near, check('656', 29)], { releaseDate: '2027-01-03' }],
    ['was not out by the earliest day read', [near, check('656', 29, { showingsOn: '2026-12-22' })], {}],
    ['has no release date', [near, check('656', 29)], { releaseDate: null }],
    ['is not playing in the US', [near, check('656', 29)], { theaterStatus: 'left' }],
    ['has no US answer', [near, check('656', 29)], { theaterStatus: 'unknown' }],
    ['plays under its title without an id', [near, check('656', 29, {}, [], ['other'])], {}],
    ['has an area without a check', [near], {}],
    ['has an area that is too big', [near, check('656', 29, { theaters: null })], {}],
    ['has an area with an old check', [near, check('656', 29, { checkedAt: '2026-12-23T06:00:00.000Z' }, [2])], {}],
  ])('is not known when the movie %s', (_case, areas, asked) => {
    expect(answer(areas, asked)).toEqual(UNKNOWN);
  });

  it('is not known without a home ZIP code or the lists of theaters', () => {
    expect(readNearHome(movie, null)).toEqual(UNKNOWN);
    expect(answer([near, check('656', 29)], {}, [])).toEqual(UNKNOWN);
  });

  it('never changes where the movie stands in the US', () => {
    const facts = { nearby_theaters: findNearbyTheaters(HOME, { areas: [near, check('656', 29)], regions: BOTH }, NOW) };
    const theaterCheck = {
      checkedAt: new Date().toISOString(), playingTmdbIds: new Set([2]), unmatchedTitles: new Set<string>(),
    };

    expect(readTheaterStanding(movie, { ...facts, theater_check: theaterCheck }))
      .toEqual({ nearHome: NO, theaterStatus: 'playing' });
    expect(readTheaterStanding(movie, facts)).toEqual({ nearHome: UNKNOWN, theaterStatus: 'unknown' });
  });

  it('is no for a movie whose US answer is not known only because its title is playing', () => {
    const standing = (checkedAt: string, title: string, areaTitles: string[] = []) => readTheaterStanding(movie, {
      nearby_theaters: findNearbyTheaters(
        HOME, { areas: [near, check('656', 29, {}, [], areaTitles)], regions: BOTH }, NOW,
      ),
      theater_check: { checkedAt, playingTmdbIds: new Set(), unmatchedTitles: new Set([title]) },
    });
    const now = new Date().toISOString();

    expect(standing(now, 'other')).toEqual({ nearHome: NO, theaterStatus: 'unknown' });
    expect(standing(now, 'other', ['other'])).toEqual({ nearHome: UNKNOWN, theaterStatus: 'unknown' });
    // Too old to say that the title is still playing.
    expect(standing('2026-01-01T06:00:00.000Z', 'other').nearHome).toEqual(UNKNOWN);
  });
});

describe('whether a movie is over near home while it plays elsewhere', () => {
  const today = '2026-12-31';
  const movieWith = (status: 'no' | 'unknown' | 'yes', releaseDate: string | null, until?: string) => ({
    nearHome: { checkedOn: null, status }, releaseDate,
    ...(until ? { showtimesDates: { from: '2026-01-01', until } } : {}),
  });

  it.each([
    ['is past the days it may have showtimes', movieWith('no', '1991-12-11', '1992-03-10'), null, true],
    ['has no such days', movieWith('no', '2026-12-04'), null, true],
    ['came out at home today', movieWith('no', '2026-11-04', '2027-02-02'), today, true],
    ['comes out at home tomorrow', movieWith('no', '2026-11-04', '2027-02-02'), '2027-01-01', false],
    ['may still come, on its last such day', movieWith('no', '2026-10-02', today), null, false],
    ['is not out yet', movieWith('no', '2027-01-01'), null, false],
    ['plays nearby', movieWith('yes', '1991-12-11', '1992-03-10'), null, false],
    ['may play nearby for all we know', movieWith('unknown', '1991-12-11', '1992-03-10'), null, false],
  ])('for one that %s', (_case, asked, firstHomeRelease, expected) => {
    expect(hasLeftNearHome(asked, firstHomeRelease, today)).toBe(expected);
  });
});

describe('the rules of a check', () => {
  it('reads Tuesday on Mondays and Saturday on Thursdays', () => {
    // From Monday to Sunday.
    expect([28, 29, 30, 31, 32, 33, 34].map((day) => findDayToRead(new Date(Date.UTC(2026, 11, day, 6)))))
      .toEqual(['2026-12-29', '2026-12-29', '2027-01-02', '2027-01-02', '2027-01-02', '2027-01-02', '2027-01-05']);
    // On a Tuesday, today counts until its showings can be over.
    expect(findDayToRead(new Date('2026-12-29T11:59:00Z'))).toBe('2026-12-29');
    expect(findDayToRead(new Date('2026-12-29T12:00:00Z'))).toBe('2027-01-02');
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
