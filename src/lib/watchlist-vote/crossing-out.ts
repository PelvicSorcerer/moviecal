import type { ListPerson, OfferedMovie, RankedMovie } from './types';

export interface CrossingOutEntry {
  offered: OfferedMovie;
  total: RankedMovie;
}

/**
 * People settling a vote by crossing its best movies out in turns on one screen, until
 * one is left. Works like the app's (`CrossingOut.swift`). Nothing here is sent or kept.
 */
export interface CrossingOut {
  /** TMDb ids, in the order they were crossed out. */
  crossedOut: number[];
  /**
   * The best matches, best first: one more than there are people, so that everyone
   * crosses out one, or as many as there are.
   */
  entries: CrossingOutEntry[];
  /** Who starts, as an index into `people`. */
  first: number;
  people: ListPerson[];
}

/**
 * Null when there is nothing to choose between. Going last is an advantage, so who
 * starts is random: `random` is a number from 0 up to 1.
 */
export function startCrossingOut(
  people: ListPerson[], movies: OfferedMovie[], ranked: RankedMovie[], random = Math.random(),
): CrossingOut | null {
  const entries = ranked.filter(({ no }) => no === 0).flatMap((total) => {
    const offered = movies.find(({ movie }) => movie.tmdbId === total.tmdbId);

    return offered ? [{ offered, total }] : [];
  });

  return people.length > 0 && entries.length > 1 ? {
    crossedOut: [],
    entries: entries.slice(0, people.length + 1),
    first: Math.floor(random * people.length),
    people,
  } : null;
}

export const isCrossedOut = ({ crossedOut }: CrossingOut, tmdbId: number) => crossedOut.includes(tmdbId);

export const leftIn = (crossing: CrossingOut) =>
  crossing.entries.filter(({ total }) => !isCrossedOut(crossing, total.tmdbId));

/** The movie it came to. Null until only one is left. */
export function lastIn(crossing: CrossingOut): CrossingOutEntry | null {
  const left = leftIn(crossing);

  return left.length === 1 ? left[0] : null;
}

/** Whose turn it is, until one movie is left. */
export const personIn = ({ crossedOut, first, people }: CrossingOut): ListPerson =>
  people[(first + crossedOut.length) % people.length];

/**
 * Leaves out movies that are no longer in the vote, and it stays the same person's turn.
 * Null once none is left.
 */
export function keepCrossingOut(crossing: CrossingOut, movies: OfferedMovie[]): CrossingOut | null {
  const isIn = (tmdbId: number) => movies.some(({ movie }) => movie.tmdbId === tmdbId);
  const crossedOut = crossing.crossedOut.filter(isIn);
  const next = {
    ...crossing,
    crossedOut,
    entries: crossing.entries.filter(({ total }) => isIn(total.tmdbId)),
    first: crossing.first + crossing.crossedOut.length - crossedOut.length,
  };

  return leftIn(next).length > 0 ? next : null;
}

export function crossOut(crossing: CrossingOut, tmdbId: number): CrossingOut {
  const left = leftIn(crossing);

  return left.length > 1 && left.some(({ total }) => total.tmdbId === tmdbId)
    ? { ...crossing, crossedOut: [...crossing.crossedOut, tmdbId] } : crossing;
}

/** Brings the last one back, and it is that person's turn again. */
export const undoCrossingOut = (crossing: CrossingOut): CrossingOut =>
  ({ ...crossing, crossedOut: crossing.crossedOut.slice(0, -1) });
