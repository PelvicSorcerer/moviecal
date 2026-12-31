/** MOV-724: the turns of crossing movies out after a vote. */
import { expect, it } from 'vitest';

import {
  crossOut, isCrossedOut, keepCrossingOut, lastIn, leftIn, personIn, startCrossingOut, undoCrossingOut, type CrossingOut,
} from '../src/lib/watchlist-vote/crossing-out';

const NAMES = ['Ana', 'Sam', 'Jo', 'Kim'];

/** With `count` movies that suit everyone, and one that doesn't. Best first is the other way around than offered. */
function start(people: number, count: number, random?: number) {
  const ids = Array.from({ length: count + 1 }, (_, id) => id);

  return startCrossingOut(
    NAMES.slice(0, people).map((name) => ({ id: name, isYou: name === 'Ana', name })),
    ids.map((id) => ({
      genres: [],
      movie: { id, posterPath: null, releaseDate: null, title: `Movie ${id}`, tmdbId: id },
      place: null,
      runtimeMinutes: null,
    })),
    [...ids].reverse().map((id) => ({ fine: 0, no: id === 0 ? 1 : 0, tmdbId: id, yes: people - (id === 0 ? 1 : 0) })),
    random,
  );
}

const idsLeft = (crossing: CrossingOut) => leftIn(crossing).map(({ total }) => total.tmdbId);

/** Crosses out the first one left until it is over. */
function finish(crossing: CrossingOut) {
  const turns: string[] = [];

  while (!lastIn(crossing) && turns.length < 10) {
    turns.push(personIn(crossing).id);
    crossing = crossOut(crossing, idsLeft(crossing)[0]);
  }

  return { last: lastIn(crossing)?.total.tmdbId, turns };
}

it.each([2, 3, 4])('gives each of %i people one turn and leaves one movie, whoever starts', (people) => {
  for (let first = 0; first < people; first += 1) {
    const crossing = start(people, 8, first / people)!;
    expect(idsLeft(crossing)).toEqual([8, 7, 6, 5, 4].slice(0, people + 1));
    expect(finish(crossing)).toEqual({
      last: 8 - people,
      turns: Array.from({ length: people }, (_, turn) => NAMES[(first + turn) % people]),
    });
  }
});

it('takes all that suit everyone when there are fewer', () => {
  const crossing = start(4, 3, 0)!;
  expect(idsLeft(crossing)).toEqual([3, 2, 1]);
  expect(finish(crossing)).toEqual({ last: 1, turns: ['Ana', 'Sam'] });
});

it('has nothing to cross out with one movie or none', () => {
  expect(start(2, 1)).toBeNull();
  expect(start(2, 0)).toBeNull();
  expect(start(2, 2)).not.toBeNull();
});

it('lets anyone start', () => {
  const starters = new Set(Array.from({ length: 200 }, () => personIn(start(3, 8)!).id));
  expect([...starters].sort()).toEqual(['Ana', 'Jo', 'Sam']);
});

it('gives that person their turn again after undo', () => {
  const crossing = start(2, 8, 0)!;
  expect(undoCrossingOut(crossing)).toEqual(crossing);

  const undone = undoCrossingOut(crossOut(crossOut(crossing, 8), 7));
  expect(personIn(undone).id).toBe('Sam');
  expect(idsLeft(undone)).toEqual([7, 6]);
  expect(lastIn(crossOut(undone, 6))?.total.tmdbId).toBe(7);
});

it('crosses out only a movie that is left, and never the last one', () => {
  let crossing = start(2, 8, 0)!;
  for (const id of [8, 8, 1]) crossing = crossOut(crossing, id);
  expect(personIn(crossing).id).toBe('Sam');
  for (const id of [7, 6]) crossing = crossOut(crossing, id);
  expect(crossing.crossedOut).toEqual([8, 7]);
  expect(lastIn(crossing)?.total.tmdbId).toBe(6);
  expect(isCrossedOut(crossing, 6)).toBe(false);
});

it('leaves out movies that left the vote without skipping anyone’s turn', () => {
  const crossing = crossOut(start(3, 4, 0)!, 4);
  const offered = crossing.entries.map((entry) => entry.offered);
  const keep = (...ids: number[]) => keepCrossingOut(crossing, offered.filter(({ movie }) => ids.includes(movie.tmdbId)));
  expect(personIn(crossing).id).toBe('Sam');
  expect([personIn(keep(4, 3, 2)!).id, idsLeft(keep(4, 3, 2)!)]).toEqual(['Sam', [3, 2]]);
  expect([personIn(keep(3, 2)!).id, keep(3, 2)!.crossedOut]).toEqual(['Sam', []]);
  expect(lastIn(keep(4, 1)!)?.total.tmdbId).toBe(1);
  expect(keep(4)).toBeNull();
});
