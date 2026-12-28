'use client';

import { useEffect, useSyncExternalStore } from 'react';

import { forgetSeenPlans } from '../friends/plans/seen-plans';
import type { WatchlistOverviewSummary, WatchlistSummary } from '../../lib/watchlist';
import { forgetFriends } from '../friends/friends-memory';

/**
 * What the Watchlists page offers someone new: a welcome until they have a movie
 * or a second list, then a tip about the calendar. Each ends for good, and this
 * browser remembers that for every account that used it. The iPhone app does the
 * same in FirstSteps.swift.
 */
export type FirstStep = 'welcome' | 'calendar-tip';

const STORAGE_KEY_PREFIX = 'moviecal:first-steps-ended:';
const DELETING_ACCOUNT_KEY = 'moviecal:deleting-account';

/** Any movie or a second list ends the welcome, however it got there. */
function hasStarted(
  watchlists: readonly WatchlistSummary[],
  summaries: Readonly<Record<string, WatchlistOverviewSummary>>,
): boolean {
  return watchlists.length > 1
    || Object.values(summaries).some(({ movieCount }) => movieCount > 0);
}

/** The step that fits these lists. A list without its counts never counts as empty. */
function findFirstStep(
  watchlists: readonly WatchlistSummary[],
  summaries: Readonly<Record<string, WatchlistOverviewSummary>>,
  isNew: boolean,
  today: string,
): FirstStep | null {
  const [first] = watchlists;

  if (watchlists.length === 1 && first.kind === 'personal' && summaries[first.id]?.movieCount === 0) {
    return 'welcome';
  }

  const hasUpcomingRelease = watchlists.some(({ id }) => (
    summaries[id]?.upcomingReleases.some(({ releaseDate }) => releaseDate >= today)
  ));

  return isNew && hasUpcomingRelease ? 'calendar-tip' : null;
}

// Storage can be turned off in the browser. A step then ends for this visit only.
const endedThisVisit = new Map<string, string>();
const listeners = new Set<() => void>();

/** The steps that have ended for this account, separated by spaces. */
function readEnded(accountId: string): string {
  const thisVisit = endedThisVisit.get(accountId) ?? '';

  try {
    const kept = window.localStorage.getItem(STORAGE_KEY_PREFIX + accountId) ?? '';
    return [...new Set(`${kept} ${thisVisit}`.split(' '))].filter(Boolean).join(' ');
  } catch {
    return thisVisit;
  }
}

function hasEnded(ended: string, step: FirstStep): boolean {
  return ended.split(' ').includes(step);
}

export function endFirstStep(accountId: string, step: FirstStep) {
  const ended = readEnded(accountId);

  if (hasEnded(ended, step)) return;

  const next = `${ended} ${step}`.trim();
  endedThisVisit.set(accountId, next);

  try {
    window.localStorage.setItem(STORAGE_KEY_PREFIX + accountId, next);
  } catch {
    // It still works for this visit.
  }

  listeners.forEach((listener) => listener());
}

/**
 * Deleting can still fail, or be cancelled at Apple, so what is kept only goes
 * once the account has. The page that says so no longer knows whose it was.
 */
export function noteAccountDeletion(accountId: string) {
  try {
    window.sessionStorage.setItem(DELETING_ACCOUNT_KEY, accountId);
  } catch {
    // Then the browser kept nothing to clear either.
  }
}

export function forgetDeletedAccount() {
  try {
    const accountId = window.sessionStorage.getItem(DELETING_ACCOUNT_KEY);

    if (!accountId) return;

    forgetFriends(accountId);
    window.localStorage.removeItem(STORAGE_KEY_PREFIX + accountId);
    forgetSeenPlans(accountId);
    window.sessionStorage.removeItem(DELETING_ACCOUNT_KEY);
    endedThisVisit.delete(accountId);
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
 * The step to show, if any. The server cannot tell what has ended in this
 * browser, so until the page has loaded the step is only `pending`: keep its
 * place without showing it, and nothing flashes or moves.
 */
export function useFirstStep({ accountId, isNew, summaries, today, watchlists }: {
  accountId: string;
  isNew: boolean;
  summaries: Readonly<Record<string, WatchlistOverviewSummary>>;
  today: string;
  watchlists: readonly WatchlistSummary[];
}): { pending: boolean; step: FirstStep | null } {
  const ended = useSyncExternalStore(subscribe, () => readEnded(accountId), () => null);
  const started = hasStarted(watchlists, summaries);
  const step = findFirstStep(watchlists, summaries, isNew, today);

  useEffect(() => {
    if (started) endFirstStep(accountId, 'welcome');
  }, [accountId, started]);

  return {
    pending: ended === null,
    step: step && ended !== null && hasEnded(ended, step) ? null : step,
  };
}
