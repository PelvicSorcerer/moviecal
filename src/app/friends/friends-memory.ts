'use client';

import { useMemo, useSyncExternalStore } from 'react';

/**
 * What this browser keeps about an account's place in each of its circles: which
 * movies in common it has seen, and whether it was asked which lists count. No names.
 * The iPhone app keeps the same (SharedMovies.swift, CountedLists.swift).
 */
interface Kept {
  answered?: true;
  /** The person changed which lists count, so movies that appear are their own doing. */
  changedLists?: true;
  /** Missing until the first look, which marks nothing. */
  seen?: number[];
}

/** By member id. */
type KeptByPlace = Record<string, Kept>;

/** One person's place in one circle. */
export interface Place {
  accountId: string;
  /** Belongs to one account in one circle. Joining again gives another. */
  memberId: string;
}

const STORAGE_KEY_PREFIX = 'moviecal:friends:';

// Storage can be turned off or full. It is then remembered for this visit only.
const thisVisit = new Map<string, KeptByPlace>();
const listeners = new Set<() => void>();

function readAll(accountId: string): KeptByPlace {
  const visited = thisVisit.get(accountId);

  if (visited) return visited;

  try {
    const kept = JSON.parse(window.localStorage.getItem(STORAGE_KEY_PREFIX + accountId) ?? '{}');

    // From when people could be in only one circle.
    if (typeof kept.memberId === 'string') {
      const { memberId, ...place } = kept;
      return { [memberId]: place };
    }

    return { ...kept.places };
  } catch {
    // As if nothing was kept.
    return {};
  }
}

const read = ({ accountId, memberId }: Place): Kept => readAll(accountId)[memberId] ?? {};

function saveAll(accountId: string, places: KeptByPlace) {
  try {
    window.localStorage.setItem(STORAGE_KEY_PREFIX + accountId, JSON.stringify({ places }));
    thisVisit.delete(accountId);
  } catch {
    thisVisit.set(accountId, places);
  }

  listeners.forEach((listener) => listener());
}

const change = ({ accountId, memberId }: Place, changes: Partial<Kept>) => saveAll(accountId, {
  ...readAll(accountId), [memberId]: { ...read({ accountId, memberId }), ...changes },
});

/** Counts these movies as seen, and returns the ones that weren't there at the last look. */
export function lookAtMovies(place: Place, tmdbIds: number[]): number[] {
  const { changedLists, seen } = read(place);
  change(place, { changedLists: undefined, seen: tmdbIds });

  return seen && !changedLists ? tmdbIds.filter((id) => !seen.includes(id)) : [];
}

/** Call before changing which lists count, and again once that is done. */
export const noteListChange = (place: Place) => change(place, { changedLists: true });

/** The person chose which lists count, also when that is only My Watchlist. */
export const answerListsQuestion = (place: Place) => change(place, { answered: true });

/** Forgets the circles that the person is no longer in, and no others. */
export function keepOnlyPlaces(accountId: string, memberIds: string[]) {
  const places = Object.entries(readAll(accountId));
  const kept = places.filter(([memberId]) => memberIds.includes(memberId));

  if (kept.length < places.length) saveAll(accountId, Object.fromEntries(kept));
}

/** For someone who left their last circle or deleted their account. */
export function forgetFriends(accountId: string) {
  thisVisit.delete(accountId);

  try {
    window.localStorage.removeItem(STORAGE_KEY_PREFIX + accountId);
  } catch {
    // The browser kept nothing.
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The person's member ids in the circles where they answered the question about
 * lists. Null until the page has loaded, because the server can't tell.
 */
export function useAnsweredPlaces(accountId: string): string[] | null {
  // Text, because a new array each time would never settle.
  const answered = useSyncExternalStore(
    subscribe,
    () => JSON.stringify(Object.entries(readAll(accountId))
      .filter(([, kept]) => kept.answered).map(([memberId]) => memberId)),
    () => null,
  );

  return useMemo(() => (answered === null ? null : JSON.parse(answered)), [answered]);
}
