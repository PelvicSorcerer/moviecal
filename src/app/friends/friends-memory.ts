'use client';

import { useSyncExternalStore } from 'react';

/**
 * What this browser keeps about an account's place in its circle: which movies in
 * common it has seen, and whether it was asked which lists count. No names. The
 * iPhone app keeps the same (SharedMovies.swift, CountedLists.swift).
 */
interface Kept {
  answered?: true;
  /** The person changed which lists count, so movies that appear are their own doing. */
  changedLists?: true;
  /** Belongs to one account in one circle. Joining again gives another. */
  memberId: string;
  /** Missing until the first look, which marks nothing. */
  seen?: number[];
}

/** One person's place in their circle. */
export interface Place {
  accountId: string;
  memberId: string;
}

const STORAGE_KEY_PREFIX = 'moviecal:friends:';

// Storage can be turned off or full. It is then remembered for this visit only.
const thisVisit = new Map<string, Kept>();
const listeners = new Set<() => void>();

function read({ accountId, memberId }: Place): Kept {
  let kept = thisVisit.get(accountId);

  try {
    kept ??= JSON.parse(window.localStorage.getItem(STORAGE_KEY_PREFIX + accountId) ?? 'null');
  } catch {
    // As if nothing was kept.
  }

  return kept?.memberId === memberId ? kept : { memberId };
}

function change(place: Place, changes: Partial<Kept>) {
  const next = { ...read(place), ...changes };

  try {
    window.localStorage.setItem(STORAGE_KEY_PREFIX + place.accountId, JSON.stringify(next));
    thisVisit.delete(place.accountId);
  } catch {
    thisVisit.set(place.accountId, next);
  }

  listeners.forEach((listener) => listener());
}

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

/** For someone who left their circle or deleted their account. */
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

/** True until the page has loaded, because the server can't tell. */
export function useHasAnsweredLists(place: Place): boolean {
  return useSyncExternalStore(subscribe, () => read(place).answered === true, () => true);
}
