import { describe, expect, it } from 'vitest';

import {
  matchImportQuery,
  parseImportLine,
  parseImportList,
  splitTrailingYear,
  type RankableMovie,
} from '../src/lib/watchlist/import';

function movie(tmdbId: number, title: string, year: number | null, voteCount = 0): RankableMovie {
  return {
    tmdbId,
    title,
    releaseDate: year ? `${year}-06-01` : null,
    posterPath: null,
    overview: null,
    voteCount,
  };
}

describe('parseImportLine', () => {
  it.each([
    ['Heat', 'Heat', null],
    ['- Heat (1995)', 'Heat', 1995],
    ['12. Heat [1995]', 'Heat', 1995],
    ['* [x] Heat - 1995', 'Heat', 1995],
    ['Heat, 1995', 'Heat', 1995],
    ['Heat\t1995', 'Heat', 1995],
    ['Heat (1995) ★★★★', 'Heat', 1995],
    ['“Heat” (1995)', 'Heat', 1995],
    ['12 Angry Men', '12 Angry Men', null],
    ['1917', '1917', null],
    ['1917 (2019)', '1917', 2019],
    ['Blade Runner 2049', 'Blade Runner 2049', null],
    ['2001: A Space Odyssey', '2001: A Space Odyssey', null],
    ['(500) Days of Summer', '(500) Days of Summer', null],
    ['Spider-Man', 'Spider-Man', null],
    ['千と千尋の神隠し', '千と千尋の神隠し', null],
  ])('reads %j', (line, title, year) => {
    expect(parseImportLine(line)).toEqual({ line, title, year });
  });

  it('skips blank lines and separators', () => {
    expect(parseImportList('Heat\r\n\n  \n---\nAlien\n').map((query) => query.title))
      .toEqual(['Heat', 'Alien']);
  });

  it('splits a bare trailing year only on request', () => {
    expect(splitTrailingYear('Alien 1979')).toEqual({ title: 'Alien', year: 1979 });
    expect(splitTrailingYear('1917')).toBeNull();
  });
});

describe('matchImportQuery', () => {
  const confident = (title: string, year: number | null, results: RankableMovie[]) =>
    matchImportQuery({ title, year }, results).confidentId;

  it('accepts one film with the same title, ignoring case, accents and punctuation', () => {
    expect(confident('amelie', null, [movie(1, 'Amélie', 2001, 9000)])).toBe(1);
    expect(confident('Oceans Eleven', null, [movie(1, 'Ocean’s Eleven', 2001, 9000)])).toBe(1);
    expect(confident('Fast and Furious', null, [movie(1, 'Fast & Furious', 2009, 9000)])).toBe(1);
  });

  it('accepts an upcoming film that has no votes yet', () => {
    expect(confident('Dune: Part Three', null, [movie(1, 'Dune: Part Three', 2026)])).toBe(1);
  });

  it('picks a far better known film among namesakes, but asks when it is close', () => {
    expect(confident('Alien', null, [movie(2, 'Alien', 2015, 12), movie(1, 'Alien', 1979, 14000)]))
      .toBe(1);
    expect(confident('Dune', null, [movie(1, 'Dune', 2021, 13000), movie(2, 'Dune', 1984, 3000)]))
      .toBeNull();
  });

  it('uses the year, allowing one year off only when no film has the exact year', () => {
    const dunes = [movie(1, 'Dune', 2021, 13000), movie(2, 'Dune', 1984, 3000)];

    expect(confident('Dune', 1984, dunes)).toBe(2);
    expect(confident('Dune', 1985, dunes)).toBe(2);
    expect(confident('Dune', 1999, dunes)).toBeNull();
  });

  it('never accepts a misspelt title', () => {
    expect(confident('The Matrx', null, [movie(1, 'The Matrix', 1999, 25000)])).toBeNull();
  });

  it('accepts a well-known film whose title differs by small words or a plural', () => {
    expect(confident('Matrix', null, [movie(1, 'The Matrix', 1999, 25000)])).toBe(1);
    expect(confident('The Time Bandits', null, [movie(1, 'Time Bandits', 1981, 2800)])).toBe(1);
    expect(confident('Time Bandit', 1981, [movie(1, 'Time Bandits', 1981, 2800)])).toBe(1);
    expect(confident('Time Bandit', 1999, [movie(1, 'Time Bandits', 1981, 2800)])).toBeNull();
  });

  it('asks when the nearly same title is obscure or far less known than another result', () => {
    expect(confident('Matrix', null, [movie(1, 'The Matrix', 2025, 4)])).toBeNull();
    expect(confident('Lord of the Rings', null, [
      movie(1, 'The Lord of the Rings: The Fellowship of the Ring', 2001, 26000),
      movie(2, 'The Lord of the Rings', 1978, 900),
    ])).toBeNull();
  });

  it('keeps an exact title ahead of its plural', () => {
    const films = [movie(1, 'Alien', 1979, 14000), movie(2, 'Aliens', 1986, 9000)];

    expect(confident('Alien', null, films)).toBe(1);
    expect(confident('Aliens', null, films)).toBe(2);
  });

  it('asks when an obscure exact title sits next to a well-known near match', () => {
    expect(confident('Matrix', null, [
      movie(1, 'The Matrix', 1999, 25000), movie(2, 'Matrix', 1998, 3),
    ])).toBeNull();
  });

  it('returns at most five suggestions, same titles first, without vote counts', () => {
    const { candidates } = matchImportQuery({ title: 'Heat', year: null }, [
      ...[1, 2, 3, 4, 5].map((id) => movie(id, `Heat ${id}`, 2000, 1)),
      movie(6, 'Heat', 1986, 90),
      movie(7, 'Heat', 1995, 200),
    ]);

    expect(candidates.map((candidate) => candidate.tmdbId)).toEqual([7, 6, 1, 2, 3]);
    expect(candidates[0]).not.toHaveProperty('voteCount');
  });
});
