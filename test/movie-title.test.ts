import { describe, expect, it, vi } from 'vitest';

import {
  CLOSE_TITLE,
  isSameTitle,
  looserQueries,
  searchNearTitles,
  titleCloseness,
} from '../src/lib/movie-title';

describe('isSameTitle', () => {
  it.each([
    ['Land of the Bad', 'Land of Bad'],
    ['The Gentleman', 'The Gentlemen'],
    ['The Time Bandits', 'Time Bandits'],
    ['12 Angry Man', '12 Angry Men'],
    ['Guardian of the Galaxy', 'Guardians of the Galaxy'],
    ['The Hunger Game', 'The Hunger Games'],
    ['Scary Stories', 'Scary Story'],
    ['Fast Furious', 'Fast & Furious'],
  ])('treats %j as %j', (typed, title) => expect(isSameTitle(typed, title)).toBe(true));

  it.each([
    ['Land of Bad', 'Bad Land'],
    ['Up', 'Us'],
    ['The Matrx', 'The Matrix'],
    ['Toy Story 2', 'Toy Story 3'],
    ['The', 'A'],
  ])('tells %j from %j', (a, b) => expect(isSameTitle(a, b)).toBe(false));
});

describe('titleCloseness', () => {
  it('tells a typo from a different film', () => {
    expect(titleCloseness('The Matrx', 'The Matrix')).toBeGreaterThanOrEqual(CLOSE_TITLE);
    expect(titleCloseness('Shawshenk Redemption', 'The Shawshank Redemption'))
      .toBeGreaterThanOrEqual(CLOSE_TITLE);
    expect(titleCloseness('Land of the Bad', 'Land of Doom')).toBeLessThan(CLOSE_TITLE);
  });
});

describe('looserQueries', () => {
  it.each([
    ['Land of the Bad', 'land bad', []],
    ['The Gentleman', 'gentlem', ['gentle']],
    ['12 Angry Man', '12 angry m', ['12 man angr']],
    ['Shawshenk Redemption', null, ['shawshenk redemp', 'redemption shawsh']],
    ['Guardian of the Galaxy', 'guardian galax', ['galaxy guard', 'guardian gala']],
    ['Schindler’s Lists', 'schindler list', ['lists schind']],
    ['Dune', 'dun', []],
    ['Up', null, []],
    ['The', null, []],
  ])('loosens %j', (title, plain, shortened) => {
    expect(looserQueries(title)).toEqual({ plain, shortened });
  });
});

describe('searchNearTitles', () => {
  it('stops at a close title and leaves out films already known', async () => {
    const known = [{ tmdbId: 1, title: 'The Time Guardian' }];
    const search = vi.fn(async (query: string) => (query === 'galaxy guard'
      ? [{ tmdbId: 2, title: 'Guardians of the Galaxy' }] : known));

    expect(await searchNearTitles('Guardian of the Galaxy', known, search))
      .toEqual([{ tmdbId: 2, title: 'Guardians of the Galaxy' }]);
    expect(search.mock.calls).toEqual([['guardian galax'], ['galaxy guard']]);
  });
});
