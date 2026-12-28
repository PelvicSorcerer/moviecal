import { describe, expect, it, vi } from 'vitest';

import {
  placeAmpersandTitles,
  CLOSE_TITLE,
  isSameTitle,
  looserQueries,
  queryWithoutAnd,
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

describe('queryWithoutAnd', () => {
  it.each([
    ['pride and prejudice', 'pride prejudice'],
    ['Me AND Earl  and the Dying Girl', 'Me Earl  the Dying Girl'],
  ])('leaves "and" out of %j', (query, without) => {
    expect(queryWithoutAnd(query)).toBe(without);
  });

  it.each(['pride & prejudice', 'And Then There Were None', 'pride and', 'and', 'Andor', 'Alexander and'])(
    'has nothing to leave out of %j',
    (query) => expect(queryWithoutAnd(query)).toBeNull(),
  );
});

describe('placeAmpersandTitles', () => {
  const films = (...titles: string[]) => titles.map((title) => ({
    title, tmdbId: [...title].reduce((id, letter) => id * 31 + letter.charCodeAt(0), 7) % 1e9,
  }));
  const add = (typed: string, found: string[], withoutAnd: string[]) => (
    placeAmpersandTitles(typed, films(...found), films(...withoutAnd)).map(({ title }) => title)
  );

  it('puts added films where the other search ranks them and keeps the found order', () => {
    expect(add(
      'fast and furious',
      ['The Fast and the Furious', 'Fast and Furious', 'Jackie Chan: Fast, Funny and Furious'],
      ['Fast & Furious Presents: Hobbs & Shaw', 'Fast & Furious', '2 Fast 2 Furious',
        'Fast and Furious', 'The Fast and the Furious', 'Fast & Furious 6'],
    )).toEqual([
      'Fast & Furious Presents: Hobbs & Shaw', 'Fast & Furious', 'The Fast and the Furious',
      'Fast and Furious', 'Jackie Chan: Fast, Funny and Furious', 'Fast & Furious 6',
    ]);
  });

  it('moves up a found film that is ranked low for its "&"', () => {
    expect(add(
      'angels and demons',
      ['Angels and Demons', 'Angels and Demons: Decoded', 'Angels & Demons'],
      ['Angels & Demons', 'Angels and Demons', 'Angels and Demons: Decoded'],
    )).toEqual(['Angels & Demons', 'Angels and Demons', 'Angels and Demons: Decoded']);
  });

  it('never moves a found film down', () => {
    expect(add(
      'you and me',
      ['You, Me and Dupree', 'You and Me', 'Just Me and You'],
      ['Me Before You', 'You and Me', 'You, Me and Dupree'],
    )).toEqual(['You, Me and Dupree', 'You and Me', 'Just Me and You']);
  });

  it('adds titles with "+" or a comma, and takes an unfinished last word', () => {
    expect(add('romeo and jul', [], ['Romeo + Juliet', 'Romeo, Juliet', 'Juliet & Romeo']))
      .toEqual(['Romeo + Juliet', 'Romeo, Juliet']);
  });

  it('leaves out films that only share the words', () => {
    expect(add('you and me', ['You and Me'], ['Me Before You', 'Now You See Me', 'You, Me & Tuscany']))
      .toEqual(['You and Me', 'You, Me & Tuscany']);
  });
});
